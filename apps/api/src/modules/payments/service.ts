import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import type { Pagination, Staff } from '@aero-group/contracts';
import { query, financialLock } from '../../db.js';
import { HttpError } from '../../http.js';
export async function list(p: Pagination) {
  const term = `%${p.q}%`;
  const where = 'c.name ILIKE $1 OR sh.shop_no ILIKE $1';
  const joins =
    'FROM receipts r JOIN sales s ON s.id=r.sale_id JOIN customers c ON c.id=s.customer_id JOIN shops sh ON sh.id=s.shop_id';
  const total = (await query(`SELECT count(*)::int total ${joins} WHERE ${where}`, [term])).rows[0]
    .total;
  const items = (
    await query(
      `SELECT r.id,r.sale_id,c.name customer,sh.shop_no,r.received_on,r.amount,r.mode,r.cheque_no,r.cheque_status,r.is_reversed,r.reversal_reason,r.unallocated ${joins} WHERE ${where} ORDER BY r.received_on DESC,r.id DESC LIMIT $2 OFFSET $3`,
      [term, p.pageSize, (p.page - 1) * p.pageSize],
    )
  ).rows;
  return { items, total, page: p.page, pageSize: p.pageSize };
}
export async function preview(sale: number, amount: string) {
  const lines = (await query('SELECT * FROM fn_preview_allocation($1,$2)', [sale, amount])).rows;
  const applied = lines.reduce<Decimal>((sum, line) => sum.plus(line.applied), new Decimal(0));
  return {
    lines,
    applied: applied.toFixed(2),
    advance: new Decimal(amount).minus(applied).toFixed(2),
  };
}
export async function record(
  staff: Staff,
  key: string,
  r: { sale_id: number; amount: string; mode: string; cheque_no?: string; received_on?: string },
) {
  const hash = createHash('sha256').update(JSON.stringify(r)).digest('hex');
  await financialLock();
  const previous = (await query('SELECT * FROM command_keys WHERE key=$1', [key])).rows[0];
  if (previous) {
    if (
      previous.actor_id !== staff.id ||
      previous.request_hash !== hash ||
      previous.path !== 'receipts'
    )
      throw new HttpError(
        409,
        'IDEMPOTENCY_CONFLICT',
        'This request key belongs to a different payment',
      );
    return previous.response;
  }
  const row = (
    await query('SELECT fn_record_receipt($1,$2,$3,$4,$5::date,$6) id', [
      r.sale_id,
      r.amount,
      r.mode,
      r.cheque_no || null,
      r.received_on || null,
      staff.id,
    ])
  ).rows[0];
  const receipt = (await query('SELECT * FROM receipts WHERE id=$1', [row.id])).rows[0];
  const sale_status = (
    await query('SELECT status,balance FROM v_sale_status WHERE sale_id=$1', [r.sale_id])
  ).rows[0];
  const result = { receipt, sale_status };
  await query(
    "INSERT INTO command_keys(key,actor_id,path,request_hash,response) VALUES($1,$2,'receipts',$3,$4::jsonb)",
    [key, staff.id, hash, JSON.stringify(result)],
  );
  return result;
}
export async function clear(receipt: number) {
  await financialLock();
  return {
    cleared: true,
    advance: (await query('SELECT fn_clear_cheque($1) advance', [receipt])).rows[0].advance,
  };
}
export async function reverse(receipt: number, reason: string, bounced: boolean) {
  await financialLock();
  await query('SELECT fn_reverse_receipt($1,$2,$3)', [receipt, reason, bounced]);
  return bounced ? { bounced: true } : { reversed: true };
}
export async function waive(fee: number, amount: string, reason: string) {
  await financialLock();
  return {
    remaining_fee: (
      await query('SELECT fn_waive_fee($1,$2,$3) remaining_fee', [fee, amount, reason])
    ).rows[0].remaining_fee,
  };
}
