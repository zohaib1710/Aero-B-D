import { beforeAll, afterAll, beforeEach, afterEach, it, expect } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDatabase, sqlFile } from './database';
let db: PGlite;
beforeAll(async () => {
  db = await createDatabase();
}, 30000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.exec(
    "BEGIN;SET app.actor_id='4';UPDATE shops SET area_sqft=10,rate_per_sqft=100000 WHERE id=1;INSERT INTO customers(name,type_id) VALUES('Stage fixture',1);",
  );
});
afterEach(async () => {
  await db.exec('ROLLBACK');
});
const rows = async (sql: string, args: unknown[] = []) => (await db.query<any>(sql, args)).rows;
async function identity() {
  return (await rows("SELECT max(id)::int id FROM customers WHERE name='Stage fixture'"))[0].id;
}
async function plan() {
  const d = (
    await rows(
      'SELECT (current_date+45)::text allocation,(current_date+65)::text confirmation,(current_date+1000)::text possession',
    )
  )[0];
  return {
    booking_amount: '190000',
    period_months: 30,
    due_day: 10,
    stages: {
      allocation: { percentage: 10, due_date: d.allocation },
      confirmation: { percentage: 8, due_date: d.confirmation },
      work_start: { percentage: 8 },
      possession: { percentage: 3, due_date: d.possession },
    },
    recurring: { monthly: 36, quarterly: 25, semiannual: 0 },
  };
}
async function create(overrides: Record<string, unknown> = {}, p?: any) {
  const c = await identity();
  const d = (await rows('SELECT current_date::text business_day'))[0].business_day;
  return (
    await rows(
      'SELECT fn_create_staged_sale($1,1,4,$2,$3,$4,$5::date,$6,$7,$8::jsonb,$9::jsonb) id',
      [
        c,
        overrides.discount ?? 0,
        overrides.additional ?? '100000',
        overrides.rate ?? null,
        overrides.date ?? d,
        overrides.reason ?? null,
        'Customer-visible sale note',
        JSON.stringify(p ?? (await plan())),
        JSON.stringify({
          mode: overrides.mode ?? 'cash',
          reference: 'REF-1',
          public_note: 'Booking note',
        }),
      ],
    )
  )[0].id;
}
it('adds exact amount discounts, rounds only percentage half-up, and charges corner premium on original price', async () => {
  await db.exec('UPDATE shops SET is_corner=true,corner_premium_pct=10 WHERE id=1');
  const c = await identity();
  for (const [input, pct] of [
    [10.24, '10.0000000000000000'],
    [10.25, '10.5000000000000000'],
    [10.75, '11.0000000000000000'],
  ]) {
    const q = (
      await rows('SELECT fn_quote_sale($1,1,$2,27000,NULL,current_date,NULL,500000) q', [c, input])
    )[0].q;
    expect(Number(q.discount_pct)).toBe(Number(pct));
    expect(q.additional_discount_amount).toBe('27000');
    expect(Number(q.net_price)).toBe(1000000 - (500000 * Number(pct)) / 100 - 27000 + 100000);
  }
  const q = (
    await rows('SELECT fn_quote_sale($1,1,0,27000,NULL,current_date,NULL,500000) q', [c])
  )[0].q;
  expect(Number(q.discount_amount)).toBe(27000);
  expect(Number(q.net_price)).toBe(1073000);
});
it('retains fixed Tanant percentages while permitting an additional amount', async () => {
  await db.exec(
    "UPDATE customer_types SET name='Tanant' WHERE id=3;INSERT INTO floors(code,name,sort_order) VALUES('LG','Lower Ground',1),('UG','Upper Ground',3);SELECT fn_install_tenant_discount_policy();UPDATE customers SET type_id=(SELECT id FROM customer_types WHERE name='Tanant') WHERE name='Stage fixture'",
  );
  const c = await identity();
  const q = (
    await rows('SELECT fn_quote_sale($1,1,NULL,12345.67,NULL,current_date,NULL,200000) q', [c])
  )[0].q;
  expect(Number(q.discount_pct)).toBe(30);
  expect(Number(q.discount_amount)).toBe(72345.67);
  expect(q.policy_id).toBeTruthy();
});
it('creates the seven-stage schedule and pending work obligation with exact reconciliation', async () => {
  const id = await create();
  const x = (
    await rows(
      'SELECT sum(amount)::text total,sum(paid_amount)::text paid,count(*)::int n FROM installments WHERE sale_id=$1',
      [id],
    )
  )[0];
  expect(x).toMatchObject({ total: '900000.00', paid: '90000.00', n: 45 });
  const work = (
    await rows("SELECT * FROM v_installment_status WHERE sale_id=$1 AND kind='work_start'", [id])
  )[0];
  expect(work.due_date).toBeNull();
  expect(work.status).toBe('awaiting_work');
  expect(Number(work.unpaid)).toBe(72000);
  const s = (await rows('SELECT * FROM v_sale_status WHERE sale_id=$1', [id]))[0];
  expect(Number(s.balance)).toBe(810000);
  expect(Number(s.due_this_month)).toBe(0);
});
it('supports all three recurring frequencies with editable due day and independent amounts', async () => {
  const p = await plan();
  p.recurring = { monthly: 36, quarterly: 12.5, semiannual: 12.5 };
  p.due_day = 31;
  const id = await create({}, p);
  const groups = await rows(
    "SELECT kind,count(*)::int n,sum(amount)::text total FROM installments WHERE sale_id=$1 AND kind IN ('monthly','quarterly','semiannual') GROUP BY kind ORDER BY kind",
    [id],
  );
  expect(groups.map((g) => [g.kind, g.n, Number(g.total)])).toEqual([
    ['monthly', 30, 324000],
    ['quarterly', 10, 112500],
    ['semiannual', 5, 112500],
  ]);
  const feb = (
    await rows(
      "SELECT * FROM fn_staged_schedule(100000,'2048-01-31',$1::jsonb) WHERE kind='monthly' ORDER BY due_date LIMIT 1",
      [
        JSON.stringify({
          ...p,
          booking_amount: '10000',
          stages: {
            allocation: { percentage: 0 },
            confirmation: { percentage: 0 },
            work_start: { percentage: 0 },
            possession: { percentage: 0 },
          },
        }),
      ],
    )
  )[0];
  expect(new Date(feb.due_date).toISOString().slice(0, 10)).toBe('2048-02-29');
});
it('records historical rate and booking/payment dates without changing inventory rate', async () => {
  const d = (await rows('SELECT (current_date-80)::text business_day'))[0].business_day;
  const p = await plan();
  p.booking_amount = '12345.67';
  const id = await create(
    { date: d, rate: '85000.25', reason: 'Original agreement entered', additional: '0' },
    p,
  );
  const s = (await rows('SELECT * FROM sales WHERE id=$1', [id]))[0];
  expect(Number(s.list_price)).toBe(850002.5);
  expect(s.pricing_source).toBe('historical_entry');
  expect(new Date(s.sold_on).toISOString().slice(0, 10)).toBe(d);
  expect((await rows('SELECT rate_per_sqft FROM shops WHERE id=1'))[0].rate_per_sqft).toBe(
    '100000.00',
  );
  const r = (await rows('SELECT * FROM receipts WHERE sale_id=$1', [id]))[0];
  expect(new Date(r.received_on).toISOString().slice(0, 10)).toBe(d);
  expect(r.backdate_reason).toBe('Original agreement entered');
  expect(r.public_note).toBe('Booking note');
});
it('pending noncash booking leaves principal untouched until confirmation', async () => {
  const id = await create({ mode: 'mom' });
  expect(
    Number((await rows('SELECT received FROM v_sale_status WHERE sale_id=$1', [id]))[0].received),
  ).toBe(0);
  const receipt = (await rows('SELECT id FROM receipts WHERE sale_id=$1', [id]))[0].id;
  await db.query('SELECT fn_confirm_payment($1,3)', [receipt]);
  expect(
    Number((await rows('SELECT received FROM v_sale_status WHERE sale_id=$1', [id]))[0].received),
  ).toBe(90000);
});
it('work events activate once, preserve individual starts, and protect paid-stage corrections', async () => {
  const id = await create();
  await db.exec("SET app.actor_id='1'");
  const d = (await rows('SELECT current_date::text business_day'))[0].business_day;
  const first = (
    await rows("SELECT fn_work_started(NULL,1,$1::date,'Shop construction commenced') result", [d])
  )[0].result;
  expect(first.affected).toHaveLength(1);
  const again = (
    await rows("SELECT fn_work_started(1,NULL,$1::date,'Floor construction commenced') result", [d])
  )[0].result;
  expect(again.affected).toHaveLength(0);
  expect(
    (
      await rows("SELECT status FROM v_installment_status WHERE sale_id=$1 AND kind='work_start'", [
        id,
      ])
    )[0].status,
  ).toBe('pending');
});
it('confirmed extra payments reduce undated obligations without losing allocations or principal', async () => {
  const id = await create();
  await db.query("SELECT fn_receive_payment($1,81000,'cash',NULL,current_date,3,'extra')", [id]);
  const x = (
    await rows(
      'SELECT sum(amount)::text total,sum(paid_amount)::text paid FROM installments WHERE sale_id=$1',
      [id],
    )
  )[0];
  expect(Number(x.total)).toBe(900000);
  expect(Number(x.paid)).toBe(171000);
  expect(
    Number(
      (
        await rows("SELECT amount FROM installments WHERE sale_id=$1 AND kind='work_start'", [id])
      )[0].amount,
    ),
  ).toBe(64800);
  const mismatches = await rows(
    'SELECT i.id FROM installments i WHERE sale_id=$1 AND paid_amount<>COALESCE((SELECT sum(a.amount) FROM receipt_allocations a JOIN receipts r ON r.id=a.receipt_id WHERE a.installment_id=i.id AND NOT r.is_reversed),0)',
    [id],
  );
  expect(mismatches).toEqual([]);
});
it('discount revisions preserve protected rows, undated stages, and the saved corner premium', async () => {
  await db.exec('UPDATE shops SET is_corner=true WHERE id=1');
  const id = await create();
  await db.exec(
    'UPDATE shops SET rate_per_sqft=200000 WHERE id=1;UPDATE document_pricing_settings SET corner_premium_pct=20',
  );
  const before = await rows(
    'SELECT id,paid_amount FROM installments WHERE sale_id=$1 AND paid_amount>0',
    [id],
  );
  await db.query(
    'SELECT fn_apply_staged_revision($1,1,10.25,25000,\'{"mode":"keep"}\',false,\'Additional negotiated discount\')',
    [id],
  );
  const s = (await rows('SELECT * FROM sales WHERE id=$1', [id]))[0];
  expect(Number(s.discount_pct)).toBe(10.5);
  expect(Number(s.corner_premium_amount)).toBe(100000);
  // 10.5% of the 190,000 booking plus 25,000 off the price.
  expect(Number(s.net_price)).toBe(1055050);
  expect(
    await rows('SELECT id,paid_amount FROM installments WHERE sale_id=$1 AND paid_amount>0', [id]),
  ).toEqual(before);
  expect(
    Number(
      (await rows('SELECT sum(amount)::text total FROM installments WHERE sale_id=$1', [id]))[0]
        .total,
    ),
  ).toBe(1055050);
  expect(
    (
      await rows(
        "SELECT count(*)::int n FROM installments WHERE sale_id=$1 AND kind='work_start' AND due_date IS NULL AND NOT retired",
        [id],
      )
    )[0].n,
  ).toBe(1);
});
it('monthly dues include arrears and the whole current month, excluding awaiting-work amounts', async () => {
  const p = await plan();
  const dates = (
    await rows(
      "SELECT (date_trunc('month',current_date)-interval '1 day')::date::text old,(date_trunc('month',current_date)+interval '1 month - 1 day')::date::text later,(current_date-90)::text booking",
    )
  )[0];
  p.stages.allocation.due_date = dates.old;
  p.stages.confirmation.due_date = dates.later;
  const id = await create({ date: dates.booking, reason: 'Historical booking' }, p);
  const s = (await rows('SELECT * FROM v_sale_status WHERE sale_id=$1', [id]))[0];
  const expected = (
    await rows(
      "SELECT sum(amount-paid_amount) FILTER(WHERE due_date<(date_trunc('month',current_date)+interval '1 month')::date)::text due FROM installments WHERE sale_id=$1",
      [id],
    )
  )[0];
  expect(Number(s.due_this_month)).toBe(Number(expected.due));
  expect(Number(s.earlier_unpaid) + Number(s.month_unpaid)).toBe(Number(s.due_this_month));
});
it('full booking produces only the booking row', async () => {
  const p = await plan();
  p.booking_amount = '1000000';
  const id = await create({}, p);
  expect((await rows('SELECT count(*)::int n FROM installments WHERE sale_id=$1', [id]))[0].n).toBe(
    1,
  );
  expect((await rows('SELECT status FROM sales WHERE id=$1', [id]))[0].status).toBe('completed');
});
it('rejects excessive combined discounts', async () => {
  const c = await identity();
  await expect(
    db.query('SELECT fn_quote_sale($1,1,10,950000,NULL,current_date,NULL,960000)', [c]),
  ).rejects.toThrow(/less than the booking amount/);
});

it('rejects a backdated booking without a reason', async () => {
  const date = (await rows('SELECT (current_date-1)::text d'))[0].d;
  await expect(create({ date })).rejects.toThrow(/reason/i);
});
it('rejects enabled stages without dates and recurring frequencies with no occurrence', async () => {
  const p = await plan();
  await db.exec('SAVEPOINT invalid_plan');
  delete (p.stages.allocation as any).due_date;
  await expect(
    db.query('SELECT * FROM fn_staged_schedule(900000,current_date,$1::jsonb)', [
      JSON.stringify(p),
    ]),
  ).rejects.toThrow(/date/i);
  await db.exec('ROLLBACK TO SAVEPOINT invalid_plan');
  p.stages.allocation.due_date = (await rows('SELECT (current_date+1)::text d'))[0].d;
  p.period_months = 2;
  await expect(
    db.query('SELECT * FROM fn_staged_schedule(900000,current_date,$1::jsonb)', [
      JSON.stringify(p),
    ]),
  ).rejects.toThrow(/period|occurrence|short/i);
});
it('protects confirmed work payments from construction date corrections', async () => {
  const date = (await rows('SELECT (current_date-40)::text d'))[0].d;
  const id = await create({ date, reason: 'Historical agreement' });
  await db.exec("SET app.actor_id='1'");
  await db.query("SELECT fn_work_started(NULL,1,current_date,'Construction started')");
  await db.query("SELECT fn_receive_payment($1,300000,'cash',NULL,current_date,3,'ordinary')", [
    id,
  ]);
  await expect(
    db.query("SELECT fn_work_started(NULL,1,current_date-1,'Correct date after payment',true)"),
  ).rejects.toThrow(/paid|confirmed/i);
});
it('the migration preserves every pre-existing financial row and version snapshot', async () => {
  const old = await createDatabase(true, '202612010002_simple_sale_plans.sql');
  try {
    await old.exec(
      "INSERT INTO customers(name,type_id) VALUES('Existing',1);SELECT fn_create_flexible_sale(1,1,4,NULL,10,fn_simple_plan(3600000,450000,12,'quarterly'),'{\"mode\":\"cash\"}');",
    );
    const tables = [
      'sales',
      'installments',
      'receipts',
      'receipt_allocations',
      'late_fees',
      'sale_versions',
    ];
    const before = Object.fromEntries(
      await Promise.all(
        tables.map(async (t) => [t, (await old.query(`SELECT * FROM ${t} ORDER BY id`)).rows]),
      ),
    );
    await old.exec(await sqlFile('supabase/migrations/202612010003_staged_sales.sql'));
    for (const t of tables) {
      const after = (await old.query<any>(`SELECT * FROM ${t} ORDER BY id`)).rows;
      expect(
        after.map((r) =>
          Object.fromEntries(Object.keys((before[t] as any[])[0] ?? {}).map((k) => [k, r[k]])),
        ),
      ).toEqual(before[t]);
    }
  } finally {
    await old.close();
  }
});

it('replacement plans support editable monthly, quarterly and semiannual shares with exact principal', async () => {
  const id = await create();
  const paid = await rows(
    'SELECT id,paid_amount FROM installments WHERE sale_id=$1 AND paid_amount>0',
    [id],
  );
  const replacement = {
    mode: 'replace',
    period_months: 6,
    due_day: 31,
    recurring: { monthly: 40, quarterly: 35, semiannual: 25 },
  };
  await db.query('SELECT fn_apply_staged_revision($1,1,0,100000,$2::jsonb,false,$3)', [
    id,
    JSON.stringify(replacement),
    'New remaining schedule agreed',
  ]);
  expect(
    await rows('SELECT id,paid_amount FROM installments WHERE sale_id=$1 AND paid_amount>0', [id]),
  ).toEqual(paid);
  const groups = await rows(
    'SELECT kind,count(*)::int n,sum(amount)::text amount FROM installments WHERE sale_id=$1 AND NOT retired AND kind<>$2 GROUP BY kind ORDER BY kind',
    [id, 'booking'],
  );
  expect(groups.map((x) => [x.kind, x.n, Number(x.amount)])).toEqual([
    ['monthly', 6, 324000],
    ['quarterly', 2, 283500],
    ['semiannual', 1, 202500],
  ]);
  expect(
    Number(
      (await rows('SELECT sum(amount)::text total FROM installments WHERE sale_id=$1', [id]))[0]
        .total,
    ),
  ).toBe(900000);
});
