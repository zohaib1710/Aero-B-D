import { beforeAll, afterAll, it, expect, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { pagination, type SaleFilters, type Staff } from '@aero-group/contracts';
import { createDatabase } from './database';
const state = vi.hoisted(() => ({ db: undefined as PGlite | undefined }));
vi.mock('../apps/api/src/db.js', () => ({
  query: async (sql: string, args: unknown[]) => state.db!.query(sql, args),
}));
import { dashboard, recoveryAlerts } from '../apps/api/src/modules/recovery/dashboard';
import { recoveryInsights } from '../apps/api/src/modules/recovery/insights';
import { saleList } from '../apps/api/src/modules/sales/repository';
const admin: Staff = {
  id: 1,
  name: 'Admin',
  email: 'admin@example.test',
  role: 'admin',
  active: true,
};
beforeAll(async () => {
  state.db = await createDatabase();
  await state.db
    .exec(`INSERT INTO customers(name,type_id,phone) VALUES('Ada Traders',1,'03001111111'),('Bilal Stores',2,'03002222222'),('Cara Homes',1,'03003333333');
    UPDATE shops SET floor_id=CASE WHEN id=2 THEN 2 ELSE 1 END WHERE id IN(1,2,3,4,5);
    INSERT INTO sales(customer_id,shop_id,officer_id,list_price,net_price,status,completed_on) VALUES
      (1,1,4,1000,1000,'active',NULL),(2,2,5,2000,2000,'active',NULL),(3,3,4,3000,3000,'completed',current_date),
      (1,4,4,4000,4000,'cancelled',NULL),(1,5,4,5000,5000,'active',NULL);
    INSERT INTO installments(sale_id,seq,kind,due_date,amount,paid_amount) VALUES
      (1,0,'booking',current_date-40,1000,100),(2,0,'booking',current_date+3,2000,200),
      (3,0,'booking',current_date-1,3000,3000),(4,0,'booking',current_date-10,4000,0),
      (5,0,'booking',current_date+11,5000,500);
    INSERT INTO late_fees(installment_id,accrued) VALUES(1,50);
    INSERT INTO receipts(sale_id,amount,mode,received_on) VALUES(1,100,'bank',current_date),(2,200,'bank',current_date),(3,3000,'bank',current_date),(5,500,'bank',current_date);
    INSERT INTO receipt_allocations(receipt_id,installment_id,amount) VALUES(1,1,100),(2,2,200),(3,3,3000),(4,5,500);`);
});
afterAll(async () => state.db?.close());

const cases: [string, SaleFilters, number[]][] = [
  ['all', {}, [1, 2, 3, 5]],
  ['floor', { floor_id: 2 }, [2]],
  ['type', { type_id: 2 }, [2]],
  ['overdue', { status: 'overdue' }, [1]],
  ['pending', { status: 'pending' }, [2, 5]],
  ['complete', { status: 'complete' }, [3]],
  ['customer search', { q: 'ada' }, [1, 5]],
  ['shop search', { q: 'B-01' }, [1]],
  ['phone search', { q: '03002222222' }, [2]],
  ['customer constraint', { customer_id: 1 }, [1, 5]],
  ['officer', { officer_id: 5 }, [2]],
  [
    'combined',
    { floor_id: 1, type_id: 1, status: 'pending', q: 'Ada', officer_id: 4, customer_id: 1 },
    [5],
  ],
  ['empty', { floor_id: 2, status: 'overdue' }, []],
];
for (const [name, filters, expected] of cases)
  it(`applies ${name} consistently to every dashboard reader`, async () => {
    const sales = await saleList(pagination.parse({ q: filters.q }), filters, admin);
    expect(sales.items.map((s) => s.sale_id).sort((a, b) => a - b)).toEqual(expected);
    const totals = await dashboard(admin, filters);
    expect(totals.totals.sales).toBe(sales.total);
    for (const [key, field] of [
      ['balance', 'balance'],
      ['received', 'received'],
      ['overdue_amount', 'overdue_amount'],
      ['pending_amount', 'pending_amount'],
      ['late_fees', 'fee_due'],
    ] as const)
      expect(Number(totals.totals[key])).toBe(
        sales.items.reduce((sum, sale) => sum + Number(sale[field]), 0),
      );
    for (const rows of [totals.by_floor, totals.by_type])
      expect(rows.reduce((sum, row) => sum + row.overdue + row.pending + row.complete, 0)).toBe(
        expected.length,
      );
    const insights = await recoveryInsights(
      admin,
      filters.floor_id,
      filters.type_id,
      filters.officer_id,
      filters,
    );
    expect(insights.ageing.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(
      Number(totals.totals.overdue_amount),
    );
    expect(insights.upcoming.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(
      Number(totals.totals.pending_amount),
    );
    expect(insights.collections.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(
      Number(totals.totals.received),
    );
    const alerts = await recoveryAlerts(admin, filters);
    for (const group of Object.values(alerts))
      for (const row of group.items) expect(expected).toContain(row.sale_id);
    expect(Object.values(alerts).reduce((sum, group) => sum + group.total, 0)).toBe(
      expected.filter((id) => id !== 5).length,
    );
  });
it('preserves baseline totals and enforces officer scope before every aggregation', async () => {
  const legacy = (await state.db!.query<{ d: unknown }>('SELECT api_dashboard() d')).rows[0].d;
  expect(await dashboard(admin, {})).toMatchObject(legacy as object);
  const officer = { ...admin, id: 4, role: 'officer' as const };
  expect(await dashboard(officer, { officer_id: 5 })).toEqual(await dashboard(officer, {}));
  expect(await recoveryAlerts(officer, { officer_id: 5 })).toEqual(
    await recoveryAlerts(officer, {}),
  );
  expect((await dashboard(officer, { customer_id: 2 })).totals.sales).toBe(0);
});
it('keeps installment alert meanings within the selected sale status', async () => {
  await state.db!.exec('BEGIN');
  try {
    await state.db!
      .exec(`UPDATE sales SET list_price=list_price+200,net_price=net_price+200 WHERE id=1;
      INSERT INTO installments(sale_id,seq,kind,due_date,amount) VALUES(1,1,'installment',current_date+1,200);`);
    const alerts = await recoveryAlerts(admin, { status: 'overdue' });
    expect(alerts.overdue.total).toBe(1);
    expect(alerts.pending.total).toBe(1);
    expect(alerts.pending.items[0].sale_id).toBe(1);
  } finally {
    await state.db!.exec('ROLLBACK');
  }
});
it('keeps sorting stable and pagination bounded within the chosen filters', async () => {
  const byBalance = await saleList(
    pagination.parse({ sort: 'balance', direction: 'asc' }),
    {},
    admin,
  );
  expect(byBalance.items.map((sale) => sale.sale_id)).toEqual([3, 1, 2, 5]);
  const second = await saleList(
    pagination.parse({ sort: 'balance', direction: 'asc', page: 2, pageSize: 1 }),
    {},
    admin,
  );
  expect(second.total).toBe(4);
  expect(second.items.map((sale) => sale.sale_id)).toEqual([1]);
  const tied = await saleList(
    pagination.parse({ sort: 'customer', direction: 'desc', q: 'Ada' }),
    {},
    admin,
  );
  expect(tied.items.map((sale) => sale.sale_id)).toEqual([1, 5]);
});
