import { beforeAll, afterAll, beforeEach, afterEach, it, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDatabase, sqlFile } from './database';

let db: PGlite;
const rows = async (sql: string, args: unknown[] = []) => (await db.query<any>(sql, args)).rows;
const fixture =
  "SET app.actor_id='4';UPDATE shops SET area_sqft=100,rate_per_sqft=100000 WHERE id IN (1,2);INSERT INTO customers(name,type_id) VALUES('Booking fixture',1);";
const customer = async () => (await rows('SELECT max(id)::int id FROM customers'))[0].id;
const quote = async (booking: number | null, additional = 0, pct = 10, shop = 1) =>
  (
    await rows('SELECT fn_quote_sale($1,$2,$3,$4,NULL,current_date,NULL,$5) q', [
      await customer(),
      shop,
      pct,
      additional,
      booking,
    ])
  )[0].q;
async function create(plan: object, mode = 'cash', shop = 1) {
  return (
    await rows(
      "SELECT fn_create_staged_sale($1,$2,4,10,0,NULL,current_date,NULL,'',$3::jsonb,$4::jsonb) id",
      [await customer(), shop, JSON.stringify(plan), JSON.stringify({ mode, reference: 'R-1' })],
    )
  )[0].id as number;
}
const sale = async (id: number) =>
  (await rows('SELECT * FROM v_sale_status WHERE sale_id=$1', [id]))[0];
const special = { booking_amount: '1000000', payments: [] };

beforeAll(async () => {
  db = await createDatabase();
}, 30000);
afterAll(async () => db.close());
beforeEach(async () => {
  await db.exec('BEGIN;' + fixture);
});
afterEach(async () => {
  await db.exec('ROLLBACK');
});

it('takes the percentage from the booking amount, not the shop price', async () => {
  const q = await quote(1000000);
  expect(Number(q.percentage_discount_amount)).toBe(100000);
  expect(Number(q.booking_payable)).toBe(900000);
  expect(Number(q.net_price)).toBe(9900000);
  const id = await create(special);
  const s = await sale(id);
  expect(Number(s.net_price)).toBe(9900000);
  expect(Number(s.received)).toBe(900000);
  expect(Number(s.balance)).toBe(9000000);
  expect(Number(s.booking_gross)).toBe(1000000);
  expect(Number(s.percentage_discount_amount)).toBe(100000);
  expect(Number(s.discount_amount)).toBe(100000);
});
it('gives no discount until a booking is entered and keeps the total below the booking', async () => {
  expect(Number((await quote(null, 5000)).net_price)).toBe(10000000);
  expect(Number((await quote(1000000, 899999)).booking_payable)).toBe(1);
  await expect(quote(1000000, 900000)).rejects.toThrow('less than the booking amount');
});
it('reconciles a standard schedule and leaves a pending cheque unpaid', async () => {
  const dates = (
    await rows(
      'SELECT (current_date+30)::text a,(current_date+60)::text b,(current_date+900)::text c',
    )
  )[0];
  const id = await create(
    {
      booking_amount: '1000000',
      period_months: 12,
      due_day: 10,
      stages: {
        allocation: { percentage: 10, due_date: dates.a },
        confirmation: { percentage: 8, due_date: dates.b },
        work_start: { percentage: 8 },
        possession: { percentage: 3, due_date: dates.c },
      },
      recurring: { monthly: 1, quarterly: 0, semiannual: 0 },
    },
    'cheque',
  );
  const total = (
    await rows(
      "SELECT sum(amount)::numeric total,sum(amount) FILTER(WHERE kind='booking')::numeric booking FROM installments WHERE sale_id=$1",
      [id],
    )
  )[0];
  expect(Number(total.total)).toBe(9900000);
  expect(Number(total.booking)).toBe(900000);
  expect(Number((await sale(id)).received)).toBe(0);
});
it('recalculates a revision on the original booking amount', async () => {
  const id = await create(special);
  await db.query('SELECT fn_apply_staged_revision($1,1,20,0,$2::jsonb,false,$3)', [
    id,
    '{"mode":"keep"}',
    'Agreed a larger discount',
  ]);
  const s = await sale(id);
  expect(Number(s.net_price)).toBe(9800000);
  expect(Number(s.received)).toBe(900000);
  expect(Number(s.balance)).toBe(8900000);
});

it('leaves sales saved before the change on the old rule, even when revised', async () => {
  const old = await createDatabase(true, '202612040002_pricing_flags.sql');
  const run = async (sql: string) => (await old.query<any>(sql)).rows;
  try {
    await old.exec('SET search_path=app,pg_catalog;' + fixture);
    const id = (
      await run(
        `SELECT fn_create_staged_sale((SELECT max(id) FROM customers),1,4,10,0,NULL,current_date,NULL,'','{"booking_amount":"1000000","period_months":12,"larger_installments":"none"}','{"mode":"cash"}') id`,
      )
    )[0].id;
    const before = await run(`SELECT net_price::text,discount_pct::text FROM sales WHERE id=${id}`);
    await old.exec(await sqlFile('supabase/migrations/202612040003_booking_discount.sql'));
    expect(
      await run(`SELECT net_price::text,discount_pct::text FROM sales WHERE id=${id}`),
    ).toEqual(before);
    await old.exec(
      `SELECT fn_apply_staged_revision(${id},1,20,0,'{"mode":"keep"}',false,'Old sale revision')`,
    );
    const s = (await run(`SELECT * FROM v_sale_status WHERE sale_id=${id}`))[0];
    expect(s.discount_basis).toBe('price');
    expect(Number(s.net_price)).toBe(8000000);
  } finally {
    await old.close();
  }
}, 60000);
