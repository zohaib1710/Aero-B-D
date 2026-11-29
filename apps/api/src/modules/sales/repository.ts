import type { Pagination, Staff, Sale } from '@aero-group/contracts';
import { query } from '../../db.js';
import { HttpError } from '../../http.js';
export async function assertAccess(staff: Staff, id: number) {
  const s = (await query('SELECT officer_id,status,customer_id FROM sales WHERE id=$1', [id]))
    .rows[0];
  if (!s) throw new HttpError(404, 'NOT_FOUND', 'Sale not found');
  if (staff.role === 'officer' && s.officer_id !== staff.id)
    throw new HttpError(403, 'FORBIDDEN', 'This sale belongs to another officer');
  return s;
}
export async function saleList(p: Pagination, filters: Record<string, unknown>, staff: Staff) {
  const args = [
    filters.status || null,
    filters.floor_id || null,
    filters.type_id || null,
    staff.role === 'officer' ? staff.id : filters.officer_id || null,
    p.q ? `%${p.q}%` : null,
    filters.customer_id || null,
  ];
  const where = `($1::text IS NULL OR status=$1) AND ($2::int IS NULL OR floor_id=$2) AND ($3::int IS NULL OR type_id=$3) AND ($4::int IS NULL OR officer_id=$4) AND ($5::text IS NULL OR customer ILIKE $5 OR shop_no ILIKE $5 OR phone ILIKE $5) AND ($6::int IS NULL OR customer_id=$6)`;
  const sort = (
    {
      customer: 'customer',
      balance: 'balance',
      shop_no: 'shop_no',
      next_due: 'next_due',
      net_price: 'net_price',
    } as Record<string, string>
  )[p.sort || ''];
  const order = sort
    ? `${sort} ${p.direction} NULLS LAST, sale_id`
    : `CASE status WHEN 'overdue' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,max_days_late DESC,next_due NULLS LAST,customer,sale_id`;
  const total = (await query(`SELECT count(*)::int total FROM v_sale_status WHERE ${where}`, args))
    .rows[0].total;
  const items = (
    await query<Sale>(
      `SELECT * FROM v_sale_status WHERE ${where} ORDER BY ${order} LIMIT $7 OFFSET $8`,
      [...args, p.pageSize, (p.page - 1) * p.pageSize],
    )
  ).rows;
  return { items, total, page: p.page, pageSize: p.pageSize };
}
export async function saleHistory(
  id: number,
  kind: 'receipts' | 'followups' | 'reminders',
  p: Pagination,
) {
  const alias = kind === 'followups' ? 'f' : 'r';
  const select =
    kind === 'receipts'
      ? 'r.id,r.sale_id,r.received_on,r.amount,r.mode,r.cheque_no,r.cheque_status,r.is_reversed,r.reversal_reason,r.unallocated'
      : kind === 'followups'
        ? 'f.*,u.name officer'
        : 'r.id,r.sale_id,r.channel,r.reminder_date,r.message,r.status,r.error,r.attempts';
  const extra = kind === 'followups' ? ' JOIN users u ON u.id=f.officer_id' : '';
  const total = (await query(`SELECT count(*)::int total FROM ${kind} WHERE sale_id=$1`, [id]))
    .rows[0].total;
  const items = (
    await query(
      `SELECT ${select} FROM ${kind} ${alias}${extra} WHERE ${alias}.sale_id=$1 ORDER BY ${alias}.id DESC LIMIT $2 OFFSET $3`,
      [id, p.pageSize, (p.page - 1) * p.pageSize],
    )
  ).rows;
  return { items, total, page: p.page, pageSize: p.pageSize };
}
