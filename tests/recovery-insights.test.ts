import { beforeAll, afterAll, it, expect, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDatabase } from './database';
const state = vi.hoisted(() => ({ db: undefined as PGlite | undefined }));
vi.mock('../apps/api/src/db.js', () => ({
  query: async (sql: string, args: unknown[]) => state.db!.query(sql, args),
}));
import { recoveryInsights } from '../apps/api/src/modules/recovery/insights';
const officer = {
  id: 4,
  role: 'officer' as const,
  active: true,
  name: 'Officer',
  email: 'officer@example.test',
};
beforeAll(async () => {
  state.db = await createDatabase();
  await state.db.exec(`INSERT INTO customers(name,type_id) VALUES('Assigned',1),('Other officer',2);
    INSERT INTO sales(customer_id,shop_id,officer_id,list_price,net_price) VALUES(1,1,4,3100,3100);
    INSERT INTO sales(customer_id,shop_id,officer_id,list_price,net_price) SELECT 2,id,5,8000,8000 FROM shops WHERE floor_id=2 ORDER BY id LIMIT 1;
    INSERT INTO sales(customer_id,shop_id,officer_id,list_price,net_price,status) VALUES(1,2,4,9000,9000,'cancelled');
    INSERT INTO installments(sale_id,seq,kind,due_date,amount,paid_amount) VALUES
      (1,0,'booking',current_date-15,1000,100),(1,1,'installment',current_date-45,200,0),
      (1,2,'installment',current_date-75,300,0),(1,3,'installment',current_date-120,400,0),
      (1,4,'installment',current_date+3,500,0),(1,5,'installment',current_date+12,700,0),
      (2,0,'booking',current_date-5,8000,0),(3,0,'booking',current_date-5,9000,0);
    INSERT INTO late_fees(installment_id,accrued,paid) VALUES(1,50,50);
    INSERT INTO receipts(sale_id,amount,mode,received_on,unallocated) VALUES(1,300,'bank',current_date,150);
    INSERT INTO receipt_allocations(receipt_id,installment_id,amount) VALUES(1,1,100);
    INSERT INTO receipt_allocations(receipt_id,fee_id,amount) VALUES(1,1,50);
    INSERT INTO receipts(sale_id,amount,mode,received_on,is_reversed) VALUES(1,250,'bank',current_date,true);
    INSERT INTO receipt_allocations(receipt_id,installment_id,amount) VALUES(2,1,250);
    INSERT INTO receipts(sale_id,amount,mode,received_on,cheque_status) VALUES(1,350,'cheque',current_date,'bounced');
    INSERT INTO receipt_allocations(receipt_id,installment_id,amount) VALUES(3,1,350);
    INSERT INTO receipts(sale_id,amount,mode,received_on) VALUES(1,75,'bank',current_date+1),(2,500,'bank',current_date);
    INSERT INTO receipt_allocations(receipt_id,installment_id,amount) VALUES(4,1,75),(5,7,500);`);
});
afterAll(async () => state.db?.close());
it('reconciles ageing bands with overdue principal and preserves exact decimal strings', async () => {
  const data = await recoveryInsights(officer);
  expect(data.ageing.map((r) => Number(r.amount))).toEqual([900, 200, 300, 400]);
  expect(data.ageing.map((r) => r.installments)).toEqual([1, 1, 1, 1]);
  const expected = (
    await state.db!.query<{ amount: string }>(
      'SELECT sum(overdue_amount)::text amount FROM v_sale_status WHERE officer_id=4',
    )
  ).rows[0].amount;
  expect(data.ageing.reduce((sum, r) => sum + Number(r.amount), 0)).toBe(Number(expected));
  expect(typeof data.ageing[0].amount).toBe('string');
});
it('builds eight consecutive seven-day periods without including overdue installments', async () => {
  const data = await recoveryInsights(officer);
  expect(data.upcoming).toHaveLength(8);
  expect(data.upcoming.slice(0, 3).map((r) => Number(r.amount))).toEqual([500, 700, 0]);
  expect(data.upcoming[0].starts_on).toBe(data.as_of);
  expect(
    (new Date(data.upcoming[1].starts_on).valueOf() -
      new Date(data.upcoming[0].starts_on).valueOf()) /
      86400000,
  ).toBe(7);
});
it('counts only principal allocations, excluding fees, advances, reversed/bounced and future receipts', async () => {
  const data = await recoveryInsights(officer);
  expect(data.collections).toHaveLength(6);
  expect(data.collections.slice(0, -1).every((r) => Number(r.amount) === 0)).toBe(true);
  expect(Number(data.collections.at(-1)!.amount)).toBe(100);
});
it('honors floor/type scopes, rejects officer overrides and excludes cancelled sales', async () => {
  expect(Number((await recoveryInsights(officer, undefined, undefined, 5)).ageing[0].amount)).toBe(
    900,
  );
  expect((await recoveryInsights(officer, 2)).ageing.every((r) => Number(r.amount) === 0)).toBe(
    true,
  );
  expect(
    (await recoveryInsights(officer, undefined, 2)).ageing.every((r) => Number(r.amount) === 0),
  ).toBe(true);
  const admin = { ...officer, id: 1, role: 'admin' as const };
  expect(Number((await recoveryInsights(admin)).ageing[0].amount)).toBe(8900);
  expect(Number((await recoveryInsights(admin, undefined, undefined, 5)).ageing[0].amount)).toBe(
    8000,
  );
  expect(
    (await recoveryInsights(admin)).collections.reduce((n, r) => n + Number(r.amount), 0),
  ).toBe(600);
});
it('returns zero-filled periods for an empty selection without changing records', async () => {
  const before = (await state.db!.query('SELECT * FROM installments ORDER BY id')).rows;
  const data = await recoveryInsights(officer, 9999);
  expect(data.ageing).toHaveLength(4);
  expect(data.upcoming).toHaveLength(8);
  expect(data.collections).toHaveLength(6);
  expect(
    [...data.ageing, ...data.upcoming, ...data.collections].every((r) => Number(r.amount) === 0),
  ).toBe(true);
  expect((await state.db!.query('SELECT * FROM installments ORDER BY id')).rows).toEqual(before);
});
