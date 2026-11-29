import { salePlanSchema, saleSchema, pagination, type Staff } from '@aero-group/contracts';
import { query, financialLock } from '../../db.js';
import { HttpError } from '../../http.js';
import * as repository from './repository.js';
export async function preview(body: unknown) {
  const p = salePlanSchema.parse(body);
  const price = (await query('SELECT * FROM fn_price($1,$2)', [p.shop_id, p.discount_pct])).rows[0];
  const max = (await query("SELECT value FROM settings WHERE key='max_discount_pct_no_approval'"))
    .rows[0]?.value;
  if (max === undefined)
    throw new HttpError(503, 'SETUP_REQUIRED', 'Business settings have not been imported');
  const schedule = (
    await query('SELECT * FROM fn_build_schedule($1,$2,$3,$4::date,$5,$6,$7::date)', [
      price.net_price,
      p.booking_amount || price.min_booking,
      p.installments,
      p.first_due,
      p.freq_months,
      p.possession_amount,
      p.possession_date || null,
    ])
  ).rows;
  return {
    ...price,
    booking_amount: p.booking_amount || price.min_booking,
    needs_approval: p.discount_pct > Number(max),
    max_discount_no_approval: Number(max),
    schedule,
  };
}
export async function create(staff: Staff, body: unknown) {
  const p = saleSchema.parse(body);
  await financialLock();
  const officer = staff.role === 'officer' ? staff.id : p.officer_id || staff.id;
  if (
    p.officer_id &&
    staff.role !== 'officer' &&
    !(await query("SELECT 1 FROM users WHERE id=$1 AND active AND role='officer'", [officer]))
      .rowCount
  )
    throw new HttpError(400, 'INVALID_OFFICER', 'Select an active sales officer');
  const result = await query(
    'SELECT fn_create_sale($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11::date) sale_id',
    [
      p.customer_id,
      p.shop_id,
      officer,
      p.discount_pct,
      ['admin', 'manager'].includes(staff.role),
      p.booking_amount,
      p.installments,
      p.first_due,
      p.freq_months,
      p.possession_amount,
      p.possession_date || null,
    ],
  );
  return result.rows[0];
}
export async function detail(staff: Staff, id: number) {
  await repository.assertAccess(staff, id);
  const sale = (await query('SELECT * FROM v_sale_status WHERE sale_id=$1', [id])).rows[0];
  if (!sale)
    throw new HttpError(
      404,
      'SALE_CANCELLED',
      'This sale is cancelled and has left the recovery list',
    );
  return {
    sale,
    schedule: (
      await query('SELECT * FROM v_installment_status WHERE sale_id=$1 ORDER BY seq', [id])
    ).rows,
    receipts: await repository.saleHistory(id, 'receipts', pagination.parse({})),
    followups: await repository.saleHistory(id, 'followups', pagination.parse({})),
    reminders: await repository.saleHistory(id, 'reminders', pagination.parse({})),
  };
}
