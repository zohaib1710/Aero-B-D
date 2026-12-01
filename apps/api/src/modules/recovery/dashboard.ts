import type { Dashboard, SaleFilters, Staff } from '@aero-group/contracts';
import { query } from '../../db.js';
import { saleScope } from '../sales/scope.js';

export async function dashboard(staff: Staff, filters: SaleFilters): Promise<Dashboard> {
  const { where, args } = saleScope(staff, filters);
  const result = await query(
    `WITH s AS (SELECT * FROM app.v_sale_status WHERE ${where})
    SELECT jsonb_build_object(
      'totals',(SELECT jsonb_build_object('sales',count(*)::int,'sale_value',COALESCE(sum(net_price),0)::text,
        'received',COALESCE(sum(received),0)::text,'balance',COALESCE(sum(balance),0)::text,
        'overdue_amount',COALESCE(sum(overdue_amount),0)::text,'pending_amount',COALESCE(sum(pending_amount),0)::text,
        'late_fees',COALESCE(sum(fee_due),0)::text,'due_this_month',COALESCE(sum(due_this_month),0)::text,'earlier_unpaid',COALESCE(sum(earlier_unpaid),0)::text,'month_unpaid',COALESCE(sum(month_unpaid),0)::text) FROM s),
      'by_status',(SELECT COALESCE(jsonb_object_agg(status,jsonb_build_object('count',n,'amount',amount)),'{}'::jsonb)
        FROM (SELECT status,count(*)::int n,CASE status WHEN 'complete' THEN sum(net_price)
          WHEN 'overdue' THEN sum(overdue_amount) ELSE sum(pending_amount) END::text amount FROM s GROUP BY status) st),
      'by_floor',(SELECT COALESCE(jsonb_agg(jsonb_build_object('floor',floor,'floor_id',floor_id,
        'overdue',overdue,'pending',pending,'complete',complete) ORDER BY floor_order,floor_id),'[]'::jsonb)
        FROM (SELECT floor,floor_id,floor_order,count(*) FILTER(WHERE status='overdue')::int overdue,
          count(*) FILTER(WHERE status='pending')::int pending,count(*) FILTER(WHERE status='complete')::int complete
          FROM s GROUP BY floor,floor_id,floor_order) f),
      'by_type',(SELECT COALESCE(jsonb_agg(jsonb_build_object('type',customer_type,'type_id',type_id,
        'overdue',overdue,'pending',pending,'complete',complete) ORDER BY type_id),'[]'::jsonb)
        FROM (SELECT customer_type,type_id,count(*) FILTER(WHERE status='overdue')::int overdue,
          count(*) FILTER(WHERE status='pending')::int pending,count(*) FILTER(WHERE status='complete')::int complete
          FROM s GROUP BY customer_type,type_id) t)) d`,
    args,
  );
  return result.rows[0].d;
}

export async function recoveryAlerts(staff: Staff, filters: SaleFilters) {
  const { where, args } = saleScope(staff, filters);
  // Counts and top rows are calculated in SQL; the alert list stays bounded.
  const rows = (
    await query(
      `WITH eligible AS (SELECT sale_id FROM app.v_sale_status WHERE ${where}),
    ranked AS (SELECT a.*,count(*) OVER(PARTITION BY kind)::int total,
      row_number() OVER(PARTITION BY kind ORDER BY days_late DESC,due_date,sale_id) position
      FROM app.v_alerts a JOIN eligible e USING(sale_id))
    SELECT * FROM ranked WHERE position<=8 ORDER BY kind,position`,
      args,
    )
  ).rows;
  return Object.fromEntries(
    ['overdue', 'pending', 'complete'].map((kind) => {
      const items = rows.filter((row) => row.kind === kind);
      return [
        kind,
        {
          total: items[0]?.total || 0,
          items: items.map(({ position, total, ...row }) => ({
            ...row,
            amount: String(row.amount),
          })),
        },
      ];
    }),
  );
}
