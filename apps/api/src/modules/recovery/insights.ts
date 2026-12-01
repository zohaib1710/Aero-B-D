import type { Staff, RecoveryInsights, SaleFilters } from '@aero-group/contracts';
import { query } from '../../db.js';
import { saleScope } from '../sales/scope.js';

// Read existing schedules and principal allocations; never infer collections from receipt face values.
export async function recoveryInsights(
  staff: Staff,
  floor?: number,
  type?: number,
  officer?: number,
  filters: SaleFilters = {},
): Promise<RecoveryInsights> {
  const { args, where } = saleScope(staff, {
    ...filters,
    floor_id: floor,
    type_id: type,
    officer_id: officer,
  });
  const result = await query(
    `WITH eligible AS (
    SELECT sale_id FROM app.v_sale_status
    WHERE ${where}
  ), unpaid AS (
    SELECT i.* FROM app.v_installment_status i JOIN eligible e ON e.sale_id=i.sale_id WHERE i.unpaid>0
  ), ages AS (
    SELECT * FROM (VALUES (1,'1–30 days',1,30),(2,'31–60 days',31,60),(3,'61–90 days',61,90),(4,'91+ days',91,2147483647)) a(position,label,lower_day,upper_day)
  ), weeks AS (
    SELECT n,current_date+n*7 starts_on,current_date+n*7+6 ends_on FROM generate_series(0,7) n
  ), months AS (
    SELECT (date_trunc('month',current_date)-interval '5 months'+n*interval '1 month')::date starts_on FROM generate_series(0,5) n
  ), allocations AS (
    SELECT r.received_on,a.amount FROM app.receipt_allocations a
    JOIN app.receipts r ON r.id=a.receipt_id JOIN eligible e ON e.sale_id=r.sale_id
    WHERE a.installment_id IS NOT NULL AND NOT r.is_reversed AND r.cheque_status<>'bounced' AND r.confirmation_status='confirmed'
      AND r.received_on>=(SELECT min(starts_on) FROM months) AND r.received_on<=current_date
  ) SELECT jsonb_build_object(
    'as_of',current_date::text,
    'ageing',(SELECT jsonb_agg(jsonb_build_object('label',label,'amount',amount,'installments',installments) ORDER BY position) FROM (
      SELECT a.position,a.label,COALESCE(sum(u.unpaid),0)::text amount,count(u.installment_id)::int installments
      FROM ages a LEFT JOIN unpaid u ON u.days_late BETWEEN a.lower_day AND a.upper_day GROUP BY a.position,a.label
    ) q),
    'upcoming',(SELECT jsonb_agg(jsonb_build_object('starts_on',starts_on::text,'ends_on',ends_on::text,'amount',amount,'installments',installments) ORDER BY starts_on) FROM (
      SELECT w.starts_on,w.ends_on,COALESCE(sum(u.unpaid),0)::text amount,count(u.installment_id)::int installments
      FROM weeks w LEFT JOIN unpaid u ON u.due_date BETWEEN w.starts_on AND w.ends_on GROUP BY w.starts_on,w.ends_on
    ) q),
    'collections',(SELECT jsonb_agg(jsonb_build_object('month',starts_on::text,'amount',amount) ORDER BY starts_on) FROM (
      SELECT m.starts_on,COALESCE(sum(a.amount),0)::text amount FROM months m
      LEFT JOIN allocations a ON a.received_on>=m.starts_on AND a.received_on<(m.starts_on+interval '1 month')
      GROUP BY m.starts_on
    ) q)
  ) insights`,
    args,
  );
  return result.rows[0].insights;
}
