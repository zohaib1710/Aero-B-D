import { checkInstrument } from '../documents/packets.js';
import { z } from 'zod';
import { Decimal } from 'decimal.js';
import {
  receiptSchema,
  id,
  positiveAmount,
  date,
  customPaymentSchema,
  paymentDecisionSchema,
  paymentReversalSchema,
  type Staff,
} from '@aero-group/contracts';
import { query } from '../../db.js';
import { HttpError } from '../../http.js';
import { assertAccess } from '../sales/repository.js';
import { checkPreview, command, fingerprint, saleState } from '../sales/commands.js';

const previewInput = z.object({
  sale_id: id,
  amount: positiveAmount,
  purpose: z.enum(['ordinary', 'extra']).default('ordinary'),
  received_on: date.optional(),
  backdate_reason: z.string().trim().min(3).max(1000).optional(),
  public_note: z.string().max(2000).optional(),
});
const decisionInput = z.object({
  action: z.enum(['confirm', 'reverse', 'bounce']),
  reason: z.string().min(3).max(1000).optional(),
  dates: z.array(customPaymentSchema).max(240).optional(),
});
async function simulated(fn: () => Promise<unknown>) {
  await query('SAVEPOINT payment_preview');
  try {
    return await fn();
  } finally {
    await query('ROLLBACK TO SAVEPOINT payment_preview');
    await query('RELEASE SAVEPOINT payment_preview');
  }
}
async function outcome(sale: number) {
  const status = (await query('SELECT * FROM v_sale_status WHERE sale_id=$1', [sale])).rows[0];
  const schedule = (
    await query(
      'SELECT kind,due_date,amount::text,paid_amount::text FROM installments WHERE sale_id=$1 AND NOT retired ORDER BY due_date,seq',
      [sale],
    )
  ).rows;
  return { status, schedule };
}
export async function preview(staff: Staff, body: unknown) {
  const p = previewInput.parse(body);
  await assertAccess(staff, p.sale_id);
  await query(
    "SELECT set_config('app.payment_backdate',$1,true),set_config('app.payment_note',$2,true)",
    [p.backdate_reason || '', p.public_note || ''],
  );
  const state = await saleState(p.sale_id);
  const lines = (await query('SELECT * FROM fn_preview_allocation($1,$2)', [p.sale_id, p.amount]))
    .rows;
  const result = (await simulated(async () => {
    const r = (
      await query("SELECT fn_receive_payment($1,$2,'cash',NULL,$3::date,$4,$5) id", [
        p.sale_id,
        p.amount,
        p.received_on || null,
        staff.id,
        p.purpose,
      ])
    ).rows[0];
    const advance = (await query('SELECT unallocated FROM receipts WHERE id=$1', [r.id])).rows[0]
      .unallocated;
    return { ...(await outcome(p.sale_id)), advance };
  })) as { status: Record<string, unknown>; schedule: unknown[]; advance: string };
  return {
    ...result,
    lines,
    applied: new Decimal(p.amount).minus(result.advance).toFixed(2),
    expected_version: state?.sale.revision,
    preview_token: fingerprint({ p, state, result }),
  };
}
export async function record(staff: Staff, key: unknown, body: unknown) {
  const p = receiptSchema.parse(body);
  return command(staff, key, 'receipts', p, async () => {
    checkInstrument(p.mode, p.instrument_details);
    const current = await preview(staff, p);
    await query("SELECT set_config('app.instrument_details',$1,true)", [
      JSON.stringify({
        ...p.instrument_details,
        on_account_of:
          p.instrument_details?.on_account_of ||
          (p.purpose === 'extra' ? 'Extra payment' : 'Installment payment'),
      }),
    ]);
    checkPreview(current.preview_token, p.preview_token);
    if (current.expected_version !== p.expected_version)
      throw new HttpError(409, 'STALE_VERSION', 'Refresh the payment preview');
    const r = (
      await query('SELECT fn_receive_payment($1,$2,$3,$4,$5::date,$6,$7) id', [
        p.sale_id,
        p.amount,
        p.mode,
        p.cheque_no || null,
        p.received_on || null,
        staff.id,
        p.purpose,
      ])
    ).rows[0];
    return {
      receipt: (await query('SELECT * FROM receipts WHERE id=$1', [r.id])).rows[0],
      ...(await outcome(p.sale_id)),
    };
  });
}
async function receipt(staff: Staff, record: number) {
  const r = (await query('SELECT * FROM receipts WHERE id=$1', [record])).rows[0];
  if (!r) throw new HttpError(404, 'NOT_FOUND', 'Payment not found');
  await assertAccess(staff, r.sale_id);
  return r;
}
export async function decisionPreview(staff: Staff, record: number, body: unknown) {
  const p = decisionInput.parse(body),
    r = await receipt(staff, record);
  if (p.action === 'reverse' && !['admin', 'manager'].includes(staff.role))
    throw new HttpError(403, 'FORBIDDEN', 'Only admin or manager may reverse a payment');
  const state = await saleState(r.sale_id);
  if (p.action !== 'confirm' && !p.dates?.length && r.confirmation_status === 'confirmed') {
    const restoration = (
      await query(
        `SELECT COALESCE(sum(a.amount),0)::text amount FROM receipt_allocations a JOIN installments i ON i.id=a.installment_id WHERE a.receipt_id=$1 AND (i.kind='extra' OR i.retired)`,
        [record],
      )
    ).rows[0].amount;
    const future = (
      await query(
        'SELECT count(*)::int n FROM installments WHERE sale_id=$1 AND (due_date>current_date OR due_date IS NULL) AND NOT retired AND amount>paid_amount',
        [r.sale_id],
      )
    ).rows[0].n;
    if (Number(restoration) > 0 && !future)
      return {
        requires_dates: true,
        restoration_amount: restoration,
        expected_version: state.sale.revision,
        preview_token: '',
        schedule: [],
        status: {},
      };
  }
  const result = await simulated(async () => {
    if (p.action === 'confirm') await query('SELECT fn_confirm_payment($1,$2)', [record, staff.id]);
    else
      await query('SELECT fn_reverse_payment($1,$2,$3,$4::jsonb)', [
        record,
        p.reason || 'Preview reversal',
        p.action === 'bounce',
        p.dates ? JSON.stringify(p.dates) : null,
      ]);
    return outcome(r.sale_id);
  });
  return {
    ...(result as Awaited<ReturnType<typeof outcome>>),
    expected_version: state.sale.revision,
    preview_token: fingerprint({ record, p, state, result }),
  };
}
export async function decide(
  staff: Staff,
  record: number,
  action: 'confirm' | 'reverse' | 'bounce',
  body: unknown,
  key: unknown,
) {
  const p =
    action === 'confirm' ? paymentDecisionSchema.parse(body) : paymentReversalSchema.parse(body);
  return command(staff, key, `receipts/${record}/${action}`, p, async () => {
    const input = { ...p, action };
    const current = await decisionPreview(staff, record, input);
    checkPreview(current.preview_token, p.preview_token);
    if (current.expected_version !== p.expected_version)
      throw new HttpError(409, 'STALE_VERSION', 'Refresh the payment preview');
    if (action === 'confirm') await query('SELECT fn_confirm_payment($1,$2)', [record, staff.id]);
    else {
      const reverse = paymentReversalSchema.parse(body);
      await query('SELECT fn_reverse_payment($1,$2,$3,$4::jsonb)', [
        record,
        reverse.reason,
        action === 'bounce',
        reverse.dates ? JSON.stringify(reverse.dates) : null,
      ]);
    }
    return { saved: true };
  });
}
export async function reject(staff: Staff, record: number, body: unknown, key: unknown) {
  const p = z.object({ reason: z.string().trim().min(3).max(1000) }).parse(body);
  return command(staff, key, `receipts/${record}/reject`, p, async () => {
    await receipt(staff, record);
    await query('SELECT fn_reject_payment($1,$2)', [record, p.reason]);
    return { rejected: true };
  });
}
