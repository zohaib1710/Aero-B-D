import { beforeAll, afterAll, beforeEach, afterEach, describe, it, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDatabase } from './database';
import { flexibleSalePlanSchema, saleRevisionSchema } from '../packages/contracts/src/index';

let db: PGlite;
beforeAll(async () => {
  db = await createDatabase();
}, 30000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.exec(
    "BEGIN;SET app.actor_id='4';UPDATE shops SET area_sqft=10,rate_per_sqft=100000 WHERE id=1;INSERT INTO customers(name,type_id) VALUES('Special fixture',1);",
  );
});
afterEach(async () => {
  await db.exec('ROLLBACK');
});

const rows = async (sql: string, args: unknown[] = []) => (await db.query<any>(sql, args)).rows;
const day = async (offset: number) =>
  (await rows('SELECT (current_date+$1::int)::text d', [offset]))[0].d as string;
async function create(
  payments: { due_date: string; amount: string }[],
  options: { date?: string; mode?: string } = {},
) {
  const customer = (await rows('SELECT max(id)::int id FROM customers'))[0].id;
  const today = await day(0);
  return (
    await rows(
      'SELECT fn_create_staged_sale($1,1,4,0,100000,NULL,$2::date,$3,$4,$5::jsonb,$6::jsonb) id',
      [
        customer,
        options.date ?? today,
        options.date ? 'Original agreement entered' : null,
        '',
        JSON.stringify({ booking_amount: '190000', payments }),
        JSON.stringify({ mode: options.mode ?? 'cash', reference: 'REF-1' }),
      ],
    )
  )[0].id as number;
}
const schedule = (sale: number) =>
  rows(
    'SELECT kind,due_date::text due,amount::text,paid_amount::text paid,status FROM v_installment_status v WHERE sale_id=$1 AND (amount>0) ORDER BY due_date,seq',
    [sale],
  );
const summary = async (sale: number) =>
  (await rows('SELECT * FROM v_sale_status WHERE sale_id=$1', [sale]))[0];
const principal = async (sale: number) =>
  (
    await rows(
      'SELECT sum(amount)::text total,sum(paid_amount)::text paid FROM installments WHERE sale_id=$1',
      [sale],
    )
  )[0];
const pay = (sale: number, amount: number, purpose = 'ordinary') =>
  rows("SELECT fn_receive_payment($1,$2,'cash',NULL,current_date,3,$3) id", [
    sale,
    amount,
    purpose,
  ]);
async function revise(sale: number, plan: unknown, discount = 0) {
  const version = (await rows('SELECT revision FROM sales WHERE id=$1', [sale]))[0].revision;
  return rows('SELECT fn_apply_staged_revision($1,$2,$3,100000,$4::jsonb,false,$5)', [
    sale,
    version,
    discount,
    JSON.stringify(plan),
    'Customer agreed new dates',
  ]);
}

describe('special sale creation', () => {
  it('keeps a booking-only sale active with an undated balance that is never overdue', async () => {
    const sale = await create([]);
    expect(await schedule(sale)).toMatchObject([
      { kind: 'booking', amount: '90000.00', paid: '90000.00' },
      { kind: 'unscheduled', due: null, amount: '810000.00', status: 'unscheduled' },
    ]);
    const s = await summary(sale);
    expect(s.status).toBe('pending');
    expect(Number(s.balance)).toBe(810000);
    for (const key of ['overdue_amount', 'pending_amount', 'due_this_month', 'max_days_late'])
      expect(Number(s[key] ?? 0)).toBe(0);
    expect(s.next_due).toBeNull();
    expect((await rows('SELECT status FROM sales WHERE id=$1', [sale]))[0].status).toBe('active');
    await db.query('SELECT fn_queue_reminders((current_date+400)::date)');
    expect(await rows('SELECT 1 FROM reminders WHERE sale_id=$1', [sale])).toHaveLength(0);
  });
  it('orders hand-entered rows by date and holds only the remainder', async () => {
    const later = await day(90),
      sooner = await day(30);
    const sale = await create([
      { due_date: later, amount: '200000.50' },
      { due_date: sooner, amount: '100000' },
    ]);
    expect((await schedule(sale)).map((r) => [r.kind, r.due, r.amount])).toEqual([
      ['booking', await day(0), '90000.00'],
      ['custom', sooner, '100000.00'],
      ['custom', later, '200000.50'],
      ['unscheduled', null, '509999.50'],
    ]);
  });
  it('adds no unscheduled row when payments reach the price exactly', async () => {
    const sale = await create([{ due_date: await day(30), amount: '810000' }]);
    expect((await schedule(sale)).map((r) => r.kind)).toEqual(['booking', 'custom']);
  });
  it('shows past rows of a backdated sale as overdue', async () => {
    const sale = await create([{ due_date: await day(-10), amount: '1000' }], {
      date: await day(-60),
    });
    expect(Number((await summary(sale)).overdue_amount)).toBe(1000);
  });
  it.each([
    ['over the balance', 5, '810000.01', /more than the balance/],
    ['before booking', -1, '10', /due date on or after/],
    ['zero', 5, '0', /positive amount/],
    ['three decimals', 5, '1.001', /two decimals/],
  ])('rejects a payment that is %s', async (_, offset, amount, message) => {
    await expect(create([{ due_date: await day(offset), amount }])).rejects.toThrow(message);
  });
  it('requires complete rows in the request contract', () => {
    const base = { customer_id: 1, shop_id: 1 };
    const plan = (payments: unknown[]) => ({ ...base, plan: { booking_amount: '1', payments } });
    expect(flexibleSalePlanSchema.safeParse(plan([])).success).toBe(true);
    expect(flexibleSalePlanSchema.safeParse(plan([{ amount: '1' }])).success).toBe(false);
    expect(flexibleSalePlanSchema.safeParse(plan([{ due_date: '2030-01-01' }])).success).toBe(
      false,
    );
    expect(
      saleRevisionSchema.parse({
        discount_pct: 10,
        reason: 'New dates',
        expected_version: 1,
        plan: { mode: 'manual', payments: [] },
      }).plan,
    ).toEqual({ mode: 'manual', payments: [] });
  });
});

describe('special sale payments', () => {
  it('settles dated rows before the unscheduled balance and completes when all is paid', async () => {
    const sale = await create([{ due_date: await day(30), amount: '100000' }]);
    await pay(sale, 150000);
    expect((await schedule(sale)).map((r) => [r.kind, r.paid])).toEqual([
      ['booking', '90000.00'],
      ['custom', '100000.00'],
      ['unscheduled', '50000.00'],
    ]);
    await pay(sale, 660000);
    expect((await rows('SELECT status FROM sales WHERE id=$1', [sale]))[0].status).toBe(
      'completed',
    );
  });
  it('preserves principal through an extra payment and its reversal', async () => {
    const sale = await create([{ due_date: await day(30), amount: '100000' }]);
    const receipt = (await pay(sale, 81000, 'extra'))[0].id;
    expect(await principal(sale)).toEqual({ total: '900000.00', paid: '171000.00' });
    await db.query("SELECT fn_reverse_payment($1,'Entered by mistake')", [receipt]);
    expect(await principal(sale)).toEqual({ total: '900000.00', paid: '90000.00' });
    expect(Number((await summary(sale)).balance)).toBe(810000);
  });
});

describe('special sale revisions', () => {
  it('adds a schedule later and keeps the agreed booking amount', async () => {
    const sale = await create([]);
    const due = await day(20);
    await revise(sale, { mode: 'manual', payments: [{ due_date: due, amount: '300000' }] });
    expect((await schedule(sale)).map((r) => [r.kind, r.due, r.amount])).toEqual([
      ['booking', await day(0), '90000.00'],
      ['custom', due, '300000.00'],
      ['unscheduled', null, '510000.00'],
    ]);
    const s = (await rows('SELECT staged_plan,revision FROM sales WHERE id=$1', [sale]))[0];
    expect(s.staged_plan.booking_amount).toBe('90000.00');
    expect(s.staged_plan.payments).toHaveLength(1);
    expect(await principal(sale)).toEqual({ total: '900000.00', paid: '90000.00' });
  });
  it('protects overdue rows and partly paid history', async () => {
    const sale = await create([{ due_date: await day(-5), amount: '100000' }], {
      date: await day(-30),
    });
    await pay(sale, 120000);
    await revise(sale, { mode: 'manual', payments: [{ due_date: await day(15), amount: '1000' }] });
    expect(await principal(sale)).toEqual({ total: '900000.00', paid: '210000.00' });
    expect(Number((await summary(sale)).balance)).toBe(690000);
    expect(Number((await summary(sale)).overdue_amount)).toBe(0);
  });
  it('keeps dates when only the discount changes', async () => {
    const sale = await create([]);
    await revise(sale, { mode: 'keep' }, 20);
    expect(Number((await summary(sale)).balance)).toBe(772000);
    expect((await schedule(sale)).at(-1)).toMatchObject({ kind: 'unscheduled', due: null });
  });
  it.each([
    ['dated today', { mode: 'manual', today: true }, /due date on or after/],
    ['generated', { mode: 'replace', period_months: 12 }, /by hand/],
  ])('refuses a revision that is %s', async (_, input: any, message) => {
    const sale = await create([]);
    const plan = input.today
      ? { mode: 'manual', payments: [{ due_date: await day(0), amount: '1' }] }
      : input;
    await expect(revise(sale, plan)).rejects.toThrow(message);
  });
});
