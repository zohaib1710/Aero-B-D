import { beforeAll, afterAll, beforeEach, afterEach, describe, it, expect } from 'vitest';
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
  await db.exec("BEGIN;SET app.actor_id='4';");
});
afterEach(async () => {
  await db.exec('ROLLBACK');
});
async function schedule(remaining: string, months: number, cadence: string, anchor = '2048-01-31') {
  return (
    await db.query<{ seq: number; kind: string; due_date: string; amount: string }>(
      'SELECT seq,kind,due_date::text,amount::text FROM fn_flexible_schedule($1::numeric+1000,fn_simple_plan($1,1000,$2,$3,$4::date))',
      [remaining, months, cadence, anchor],
    )
  ).rows;
}
async function create(mode = 'cash') {
  const customer = (
    await db.query<{ id: number }>(
      "INSERT INTO customers(name,type_id) VALUES('Simple plan fixture',1) RETURNING id",
    )
  ).rows[0].id;
  await db.exec('UPDATE shops SET area_sqft=10,rate_per_sqft=10000 WHERE id=1');
  return (
    await db.query<{ id: number }>(
      `SELECT fn_create_flexible_sale($1,1,4,NULL,10,fn_simple_plan(81000,9000,12,'quarterly'),$2::jsonb) id`,
      [customer, JSON.stringify({ mode, reference: 'REF-1' })],
    )
  ).rows[0].id;
}
describe('simple weighted monthly schedules', () => {
  it.each([
    ['none', 0],
    ['quarterly', 4],
    ['semiannual', 2],
  ] as const)('generates exactly one installment per month for %s', async (cadence, special) => {
    const rows = await schedule('120000', 12, cadence);
    expect(rows).toHaveLength(13);
    const monthly = rows.slice(1);
    expect(monthly.filter((r) => r.kind === cadence)).toHaveLength(special);
    expect(monthly.reduce((sum, r) => sum + Number(r.amount), 0)).toBeCloseTo(120000, 2);
    if (cadence === 'quarterly')
      expect(monthly.map((r) => Number(r.amount))).toEqual([
        7500, 7500, 15000, 7500, 7500, 15000, 7500, 7500, 15000, 7500, 7500, 15000,
      ]);
    expect(monthly[0].due_date).toBe('2048-02-29');
    expect(monthly[1].due_date).toBe('2048-03-31');
  });
  it('does not extend short periods and absorbs rounding only in the last payment', async () => {
    const short = await schedule('100.01', 2, 'quarterly', '2047-01-31');
    expect(short.slice(1).map((r) => r.amount)).toEqual(['50.01', '50.00']);
    expect(short[1].due_date).toBe('2047-02-28');
    const uneven = await schedule('100.01', 7, 'semiannual');
    expect(uneven.slice(1).reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0)).toBe(
      10001,
    );
    expect(uneven[6].kind).toBe('semiannual');
  });
  it('supports full booking and rejects invalid periods, cadence, tiny amounts and overbooking', async () => {
    expect(await schedule('0', 12, 'none')).toHaveLength(1);
    for (const args of [
      ['1', 0, 'none'],
      ['1', 241, 'none'],
      ['1', 1, 'bad'],
      ['0.01', 12, 'quarterly'],
      ['-1', 12, 'none'],
    ]) {
      await db.exec('SAVEPOINT invalid');
      await expect(schedule(String(args[0]), Number(args[1]), String(args[2]))).rejects.toThrow();
      await db.exec('ROLLBACK TO SAVEPOINT invalid');
    }
  });
  it('saves exactly the generated amounts and retains automatic booking confirmation', async () => {
    const id = await create();
    const result = (
      await db.query<any>(
        `SELECT s.original_property_price::text,s.net_price::text,v.received::text,
      (SELECT sum(amount)::text FROM installments WHERE sale_id=s.id) scheduled FROM sales s JOIN v_sale_status v ON v.sale_id=s.id WHERE s.id=$1`,
        [id],
      )
    ).rows[0];
    expect(result).toMatchObject({
      original_property_price: '100000.00',
      net_price: '90000.00',
      received: '9000.00',
      scheduled: '90000.00',
    });
    const rows = (
      await db.query<any>(
        'SELECT kind,amount::text,due_date::text FROM installments WHERE sale_id=$1 ORDER BY seq',
        [id],
      )
    ).rows;
    const expected = await schedule(
      '81000',
      12,
      'quarterly',
      (await db.query<any>('SELECT current_date::text today')).rows[0].today,
    );
    expect(rows).toEqual(
      expected.map(({ kind, amount, due_date }, i) => ({
        kind,
        amount: i === 0 ? '9000.00' : amount,
        due_date,
      })),
    );
  });
  it('uses the immutable original price after inventory changes and preserves paid history on revision', async () => {
    const id = await create();
    const before = (
      await db.query<any>(
        'SELECT id,paid_amount::text FROM installments WHERE sale_id=$1 ORDER BY id',
        [id],
      )
    ).rows;
    await db.exec('UPDATE shops SET rate_per_sqft=20000 WHERE id=1');
    const p = (
      await db.query<any>(`SELECT fn_simple_revision_plan($1,20,'{"mode":"keep"}') plan`, [id])
    ).rows[0].plan;
    await db.query(
      "SELECT fn_apply_revision($1,1,(SELECT original_property_price FROM sales WHERE id=$1),20,$2::jsonb,false,'Additional customer discount')",
      [id, JSON.stringify(p)],
    );
    expect(
      (await db.query<any>('SELECT net_price::text FROM sales WHERE id=$1', [id])).rows[0]
        .net_price,
    ).toBe('80000.00');
    expect(
      (
        await db.query<any>(
          "SELECT count(*)::int count FROM installments WHERE sale_id=$1 AND NOT retired AND kind='quarterly'",
          [id],
        )
      ).rows[0].count,
    ).toBe(4);
    const after = (
      await db.query<any>(
        'SELECT id,paid_amount::text FROM installments WHERE sale_id=$1 AND id=ANY($2::int[]) ORDER BY id',
        [id, before.map((r) => r.id)],
      )
    ).rows;
    expect(after).toEqual(before);
    expect(
      (
        await db.query<any>('SELECT sum(amount)::text total FROM installments WHERE sale_id=$1', [
          id,
        ])
      ).rows[0].total,
    ).toBe('80000.00');
    await expect(
      db.query('UPDATE sales SET original_property_price=1 WHERE id=$1', [id]),
    ).rejects.toThrow('cannot be changed');
  });
  it('protects overdue obligations and fees unless explicitly restructured', async () => {
    const id = await create();
    await db.query('UPDATE installments SET due_date=current_date-30 WHERE sale_id=$1 AND seq=1', [
      id,
    ]);
    await db.query(
      'INSERT INTO late_fees(installment_id,accrued) SELECT id,100 FROM installments WHERE sale_id=$1 AND seq=1',
      [id],
    );
    const p = (
      await db.query<any>(`SELECT fn_simple_revision_plan($1,20,'{"mode":"keep"}') plan`, [id])
    ).rows[0].plan;
    const view = (
      await db.query<any>('SELECT fn_revision_preview($1,100000,20,$2::jsonb,false) v', [
        id,
        JSON.stringify(p),
      ])
    ).rows[0].v;
    expect(Number(view.protected_due)).toBe(5062.5);
    const replacement = (
      await db.query<any>(
        `SELECT fn_simple_revision_plan($1,20,'{"mode":"replace","period_months":6,"larger_installments":"semiannual"}',true) plan`,
        [id],
      )
    ).rows[0].plan;
    await db.exec("SET app.actor_id='1'");
    await db.query(
      "SELECT fn_apply_revision($1,1,100000,20,$2::jsonb,true,'Restructure overdue payments')",
      [id, JSON.stringify(replacement)],
    );
    expect(
      (await db.query<any>('SELECT sum(accrued)::text fees FROM late_fees')).rows[0].fees,
    ).toBe('100.00');
    expect(
      (
        await db.query<any>(
          'SELECT count(*)::int count FROM installments WHERE sale_id=$1 AND NOT retired AND amount>paid_amount',
          [id],
        )
      ).rows[0].count,
    ).toBe(6);
  });
  it('requires new dates when no future obligations remain and blocks reductions below principal', async () => {
    const id = await create();
    await db.query('UPDATE installments SET due_date=current_date WHERE sale_id=$1', [id]);
    await db.exec('SAVEPOINT dates');
    await expect(
      db.query(`SELECT fn_simple_revision_plan($1,0,'{"mode":"keep"}')`, [id]),
    ).rejects.toThrow('No future payment dates');
    await db.exec('ROLLBACK TO SAVEPOINT dates');
    await expect(
      db.query(
        `SELECT fn_simple_revision_plan($1,99,'{"mode":"replace","period_months":6,"larger_installments":"none"}')`,
        [id],
      ),
    ).rejects.toThrow('confirmed principal');
  });
});

it('rehearses the follow-up migration against populated historical data without changing financial rows', async () => {
  const legacy = await createDatabase(true, '202612010001_flexible_sales.sql');
  try {
    await legacy.exec(
      "INSERT INTO customers(name,type_id) VALUES('Historical customer',1);SELECT fn_create_sale(1,1,4,0,false,450000,12,current_date+5,1);",
    );
    const tables = ['sales', 'installments', 'receipts', 'receipt_allocations', 'late_fees'];
    const before = new Map<string, unknown>();
    for (const table of tables)
      before.set(table, (await legacy.query(`SELECT * FROM ${table} ORDER BY id`)).rows);
    await legacy.exec(await sqlFile('supabase/migrations/202612010002_simple_sale_plans.sql'));
    for (const table of tables) {
      const after = (await legacy.query<any>(`SELECT * FROM ${table} ORDER BY id`)).rows;
      if (table === 'sales') for (const row of after) delete row.original_property_price;
      expect(after).toEqual(before.get(table));
    }
  } finally {
    await legacy.close();
  }
}, 30000);
