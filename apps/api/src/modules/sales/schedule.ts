import type {
  Staff,
  Pagination,
  CustomerSchedule,
  CurrentScheduleRow,
} from '@aero-group/contracts';
import { query } from '../../db.js';
import { HttpError } from '../../http.js';
import { assertAccess } from './repository.js';

// One read model for sale screens, customer schedules and current document exports.
export async function currentSchedule(
  staff: Staff,
  customer: number,
  sale?: number,
  page?: Pagination,
): Promise<CustomerSchedule> {
  const identity = (
    await query<{ id: number; name: string }>('SELECT id,name FROM customers WHERE id=$1', [
      customer,
    ])
  ).rows[0];
  if (!identity) throw new HttpError(404, 'NOT_FOUND', 'Customer not found');
  if (sale) {
    const selected = await assertAccess(staff, sale);
    if (selected.customer_id !== customer)
      throw new HttpError(
        400,
        'SALE_CUSTOMER_MISMATCH',
        'This sale does not belong to this customer',
      );
    if (selected.status === 'cancelled')
      throw new HttpError(
        404,
        'SALE_CANCELLED',
        'This sale is cancelled. Open an earlier version to see its schedule.',
      );
  }
  const officer = staff.role === 'officer' ? staff.id : null;
  const choices = (
    await query<CustomerSchedule['sales'][number]>(
      `SELECT s.id sale_id,sh.shop_no,f.name floor,s.revision FROM sales s JOIN shops sh ON sh.id=s.shop_id JOIN floors f ON f.id=sh.floor_id
    WHERE s.customer_id=$1 AND s.status IN ('active','completed') AND ($2::int IS NULL OR s.officer_id=$2) ORDER BY f.sort_order,sh.shop_no,s.id`,
      [customer, officer],
    )
  ).rows;
  const cte = `WITH obligations AS (
    SELECT v.*,i.retired,s.customer_id,sh.shop_no,f.name floor,s.revision FROM v_installment_status v
    JOIN installments i ON i.id=v.installment_id JOIN sales s ON s.id=v.sale_id JOIN shops sh ON sh.id=s.shop_id JOIN floors f ON f.id=sh.floor_id
    WHERE s.customer_id=$1 AND ($2::int IS NULL OR s.officer_id=$2) AND ($3::int IS NULL OR s.id=$3)
      AND s.status IN ('active','completed') AND (NOT i.retired OR v.unpaid>0 OR v.paid_amount>0 OR v.fee_due>0))`;
  const args = [customer, officer, sale || null];
  const aggregate = (
    await query(
      cte +
        ` SELECT count(*)::int total,current_date::text as_of,
    COALESCE(sum(amount),0)::text scheduled,COALESCE(sum(paid_amount),0)::text paid,
    COALESCE(sum(unpaid),0)::text remaining,COALESCE(sum(fee_due),0)::text fees FROM obligations`,
      args,
    )
  ).rows[0];
  const items = (
    await query<CurrentScheduleRow>(
      cte +
        ` SELECT * FROM obligations ORDER BY due_date,sale_id,seq,installment_id LIMIT $4 OFFSET $5`,
      [...args, page?.pageSize ?? null, page ? (page.page - 1) * page.pageSize : 0],
    )
  ).rows;
  return {
    customer: identity,
    items,
    total: aggregate.total,
    page: page?.page ?? 1,
    pageSize: page?.pageSize ?? Math.max(1, aggregate.total),
    totals: {
      scheduled: aggregate.scheduled,
      paid: aggregate.paid,
      remaining: aggregate.remaining,
      fees: aggregate.fees,
    },
    sales: choices,
    as_of: aggregate.as_of,
  };
}
