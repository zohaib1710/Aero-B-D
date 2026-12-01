import type { Pagination, Staff, Customer } from '@aero-group/contracts';
import { query } from '../../db.js';
export const findCustomer = async (id: number) =>
  (
    await query<Customer>(
      'SELECT c.*,t.name customer_type FROM customers c JOIN customer_types t ON t.id=c.type_id WHERE c.id=$1',
      [id],
    )
  ).rows[0];
export async function assignedToCustomer(user: Staff, id: number) {
  return (
    (
      await query('SELECT 1 FROM sales WHERE customer_id=$1 AND officer_id=$2 LIMIT 1', [
        id,
        user.id,
      ])
    ).rowCount! > 0
  );
}
export async function listCustomers(p: Pagination) {
  const term = `%${p.q}%`;
  const sort =
    ({ name: 'c.name', type: 't.name', created_at: 'c.created_at' } as Record<string, string>)[
      p.sort || 'name'
    ] || 'c.name';
  const params = [term];
  const count = await query(
    'SELECT count(*)::int total FROM customers c WHERE c.name ILIKE $1 OR c.cnic ILIKE $1 OR c.phone ILIKE $1',
    params,
  );
  const rows = await query<Customer>(
    `SELECT c.*,t.name customer_type FROM customers c JOIN customer_types t ON t.id=c.type_id WHERE c.name ILIKE $1 OR c.cnic ILIKE $1 OR c.phone ILIKE $1 ORDER BY ${sort} ${p.direction},c.id LIMIT $2 OFFSET $3`,
    [...params, p.pageSize, (p.page - 1) * p.pageSize],
  );
  return { items: rows.rows, total: count.rows[0].total, page: p.page, pageSize: p.pageSize };
}
export async function saveCustomer(
  id: number | undefined,
  data: Record<string, unknown>,
  actor: number,
) {
  const allowed = [
    'name',
    'cnic',
    'phone',
    'whatsapp',
    'address',
    'email',
    'type_id',
    'opt_out',
    'application_details',
  ];
  const keys = allowed.filter((k) => data[k] !== undefined);
  if (!id) {
    const values = { ...data, whatsapp: data.whatsapp || data.phone, created_by: actor };
    const fields = [...keys.filter((k) => k !== 'whatsapp'), 'whatsapp', 'created_by'];
    return (
      await query<Customer>(
        `INSERT INTO customers(${fields.join(',')}) VALUES(${fields.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`,
        fields.map((k) => values[k as keyof typeof values]),
      )
    ).rows[0];
  }
  return (
    await query<Customer>(
      `UPDATE customers SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE id=$1 RETURNING *`,
      [id, ...keys.map((k) => data[k])],
    )
  ).rows[0];
}
export async function profileSummary(id: number, officer: number | null) {
  return (
    await query(
      `SELECT COALESCE(sum(due_this_month),0)::text due_this_month,COALESCE(sum(earlier_unpaid),0)::text earlier_unpaid,COALESCE(sum(month_unpaid),0)::text month_unpaid,count(*)::int sales,COALESCE(sum(balance),0)::text balance,COALESCE(sum(received),0)::text received,COALESCE(sum(overdue_amount),0)::text overdue_amount,COALESCE(sum(fee_due),0)::text fee_due FROM v_sale_status WHERE customer_id=$1 AND ($2::int IS NULL OR officer_id=$2)`,
      [id, officer],
    )
  ).rows[0];
}
export async function profileHistory(
  customer: number,
  officer: number | null,
  kind: 'receipts' | 'followups' | 'reminders',
  p: Pagination,
) {
  const alias = kind === 'receipts' ? 'r' : kind === 'followups' ? 'f' : 'r';
  const filter = `s.customer_id=$1 AND ($2::int IS NULL OR s.officer_id=$2)`;
  const select =
    kind === 'receipts'
      ? 'r.confirmation_status,r.purpose,r.confirmed_by,r.confirmed_at,r.id,r.sale_id,r.amount,r.received_on,r.mode,r.cheque_no,r.cheque_status,r.is_reversed,r.reversal_reason,r.unallocated'
      : kind === 'followups'
        ? 'f.*,u.name officer'
        : 'r.id,r.sale_id,r.channel,r.reminder_date,r.message,r.status,r.error,r.attempts';
  const extra = kind === 'followups' ? ' JOIN users u ON u.id=f.officer_id' : '';
  const count = (
    await query(
      `SELECT count(*)::int total FROM ${kind} ${alias} JOIN sales s ON s.id=${alias}.sale_id WHERE ${filter}`,
      [customer, officer],
    )
  ).rows[0].total;
  const items = (
    await query(
      `SELECT ${select},sh.shop_no FROM ${kind} ${alias} JOIN sales s ON s.id=${alias}.sale_id JOIN shops sh ON sh.id=s.shop_id${extra} WHERE ${filter} ORDER BY ${alias}.id DESC LIMIT $3 OFFSET $4`,
      [customer, officer, p.pageSize, (p.page - 1) * p.pageSize],
    )
  ).rows;
  return { items, total: count, page: p.page, pageSize: p.pageSize };
}
