import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Staff } from '@aero-group/contracts';
import { query, financialLock } from '../../db.js';
import { HttpError } from '../../http.js';
export const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function checkPreview(actual: string, expected?: string) {
  if (!expected || actual !== expected)
    throw new HttpError(
      409,
      'STALE_PREVIEW',
      'The sale or payment changed. Refresh and review the preview before saving.',
    );
}
export async function saleState(sale: number) {
  return (
    await query(
      `SELECT jsonb_build_object('sale',to_jsonb(s),'date',current_date::text,
 'installments',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM installments i WHERE sale_id=s.id),
 'fees',(SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM late_fees f JOIN installments i ON i.id=f.installment_id WHERE i.sale_id=s.id),
 'receipts',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM receipts r WHERE sale_id=s.id)) state FROM sales s WHERE id=$1`,
      [sale],
    )
  ).rows[0]?.state;
}
export async function command<T>(
  staff: Staff,
  key: unknown,
  path: string,
  body: unknown,
  apply: () => Promise<T>,
): Promise<T> {
  const uuid = z.string().uuid().parse(key),
    hash = fingerprint(body);
  await financialLock();
  const previous = (await query('SELECT * FROM command_keys WHERE key=$1', [uuid])).rows[0];
  if (previous) {
    if (previous.actor_id !== staff.id || previous.path !== path || previous.request_hash !== hash)
      throw new HttpError(
        409,
        'IDEMPOTENCY_CONFLICT',
        'This form was already used for something else. Refresh the page and try again.',
      );
    return previous.response as T;
  }
  const result = await apply();
  await query(
    'INSERT INTO command_keys(key,actor_id,path,request_hash,response) VALUES($1,$2,$3,$4,$5::jsonb)',
    [uuid, staff.id, path, hash, JSON.stringify(result)],
  );
  return result;
}
