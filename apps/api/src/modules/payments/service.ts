import type { Pagination } from '@aero-group/contracts';
import { query, financialLock } from '../../db.js';
export async function list(p: Pagination, status?: string) {
  const term = `%${p.q}%`;
  const where =
    '(c.name ILIKE $1 OR sh.shop_no ILIKE $1) AND ($2::text IS NULL OR r.confirmation_status=$2)';
  const joins =
    'FROM receipts r JOIN sales s ON s.id=r.sale_id JOIN customers c ON c.id=s.customer_id JOIN shops sh ON sh.id=s.shop_id';
  const total = (
    await query(`SELECT count(*)::int total ${joins} WHERE ${where}`, [term, status || null])
  ).rows[0].total;
  const items = (
    await query(
      `SELECT r.confirmation_status,r.purpose,r.confirmed_by,r.confirmed_at,r.id,r.sale_id,c.name customer,sh.shop_no,r.received_on,r.amount,r.mode,r.cheque_no,r.cheque_status,r.is_reversed,r.reversal_reason,r.unallocated ${joins} WHERE ${where} ORDER BY r.received_on DESC,r.id DESC LIMIT $3 OFFSET $4`,
      [term, status || null, p.pageSize, (p.page - 1) * p.pageSize],
    )
  ).rows;
  return { items, total, page: p.page, pageSize: p.pageSize };
}
export async function waive(fee: number, amount: string, reason: string) {
  await financialLock();
  return {
    remaining_fee: (
      await query('SELECT fn_waive_fee($1,$2,$3) remaining_fee', [fee, amount, reason])
    ).rows[0].remaining_fee,
  };
}
