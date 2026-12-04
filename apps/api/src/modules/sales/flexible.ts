import {
  newSaleReadiness,
  assertComplete,
  checkInstrument,
  issuePacket,
} from '../documents/packets.js';
import {
  flexibleSalePlanSchema,
  flexibleSaleSchema,
  saleRevisionSchema,
  salePricingSchema,
  pagination,
  type Staff,
} from '@aero-group/contracts';
import { query } from '../../db.js';
import { HttpError } from '../../http.js';
import { assertAccess } from './repository.js';
import { checkPreview, command, fingerprint, saleState } from './commands.js';
export async function pricing(body: unknown) {
  const p = salePricingSchema.parse(body);
  await query('SELECT id FROM document_pricing_settings WHERE id FOR SHARE');
  return (
    await query(
      'SELECT fn_quote_sale($1,$2,$3,$4,$5,COALESCE($6::date,current_date),NULL,$7) price',
      [
        p.customer_id,
        p.shop_id,
        p.discount_pct ?? null,
        p.additional_discount_amount,
        p.historical_rate ?? null,
        p.booking_date ?? null,
        p.booking_amount ?? null,
      ],
    )
  ).rows[0].price;
}
export async function preview(body: unknown) {
  const p = flexibleSalePlanSchema.parse(body);
  const price = await pricing(pickPricing(p));
  // The entered booking is the agreed figure; the schedule starts from what is actually received.
  const received = price.booking_payable as string;
  const plan = { ...p.plan, booking_amount: received };
  const shop = (
    await query(
      'SELECT s.status,COALESCE(s.work_started_on,f.work_started_on) work FROM shops s JOIN floors f ON f.id=s.floor_id WHERE s.id=$1',
      [p.shop_id],
    )
  ).rows[0];
  if (shop?.status !== 'available')
    throw new HttpError(409, 'SHOP_UNAVAILABLE', 'This shop is no longer available');
  const anchor = p.booking_date || (await query('SELECT current_date::text date')).rows[0].date;
  const schedule =
    'stages' in p.plan
      ? (
          await query(
            'SELECT seq,kind,due_date,amount::text FROM fn_staged_schedule($1,$2::date,$3::jsonb,$4::date)',
            [price.net_price, anchor, JSON.stringify(plan), shop.work],
          )
        ).rows
      : 'payments' in p.plan
        ? (
            await query(
              'SELECT seq,kind,due_date,amount::text FROM fn_special_schedule($1,$2::date,$3::jsonb)',
              [price.net_price, anchor, JSON.stringify(plan)],
            )
          ).rows
        : (
            await query(
              "SELECT seq,kind,CASE WHEN kind='booking' THEN $3::date ELSE due_date END due_date,amount::text FROM fn_flexible_schedule($1,fn_simple_plan($1::numeric-$2::numeric,$2,$4,$5,$3::date))",
              [price.net_price, received, anchor, p.plan.period_months, p.plan.larger_installments],
            )
          ).rows;
  const readiness = await newSaleReadiness(p.customer_id, p.shop_id, p.application);
  const result = {
    ...price,
    application_checklist: readiness.checklist,
    application_identity: readiness.identity,
    booking_date: anchor,
    schedule,
    remaining_balance: (
      await query('SELECT ($1::numeric-$2::numeric)::text amount', [price.net_price, received])
    ).rows[0].amount,
  };
  return { ...result, preview_token: fingerprint(result) };
}
function pickPricing(p: ReturnType<typeof flexibleSalePlanSchema.parse>) {
  return {
    customer_id: p.customer_id,
    shop_id: p.shop_id,
    discount_pct: p.discount_pct,
    additional_discount_amount: p.additional_discount_amount,
    booking_date: p.booking_date,
    historical_rate: p.historical_rate,
    booking_amount: p.plan.booking_amount,
  };
}
export async function create(staff: Staff, body: unknown, key: unknown) {
  const p = flexibleSaleSchema.parse(body);
  return command(staff, key, 'sales', p, async () => {
    await query('SELECT id FROM shops WHERE id=$1 FOR UPDATE', [p.shop_id]);
    const current = await preview({ ...pickPricing(p), plan: p.plan, application: p.application });
    assertComplete(current.application_checklist);
    checkInstrument(p.payment.mode, p.payment.instrument_details);
    await query("SELECT set_config('app.instrument_details',$1,true)", [
      JSON.stringify(p.payment.instrument_details || {}),
    ]);
    checkPreview(current.preview_token, p.preview_token);
    const officer = staff.role === 'officer' ? staff.id : p.officer_id || staff.id;
    if (
      p.officer_id &&
      staff.role !== 'officer' &&
      !(await query("SELECT 1 FROM users WHERE id=$1 AND active AND role='officer'", [officer]))
        .rowCount
    )
      throw new HttpError(400, 'INVALID_OFFICER', 'Select an active sales officer');
    const created = (
      await query(
        'SELECT fn_create_staged_sale($1,$2,$3,$4,$5,$6,$7::date,$8,$9,$10::jsonb,$11::jsonb) sale_id',
        [
          p.customer_id,
          p.shop_id,
          officer,
          p.discount_pct ?? null,
          p.additional_discount_amount,
          p.historical_rate ?? null,
          current.booking_date,
          p.backdate_reason ?? null,
          p.public_notes ?? '',
          JSON.stringify(p.plan),
          JSON.stringify(p.payment),
        ],
      )
    ).rows[0];
    await query('UPDATE sales SET application=$2::jsonb WHERE id=$1', [
      created.sale_id,
      JSON.stringify(p.application || { place: 'Karachi' }),
    ]);
    const revision = (await query('SELECT revision FROM sales WHERE id=$1', [created.sale_id]))
      .rows[0].revision;
    const document = await issuePacket(staff, created.sale_id, revision, undefined, true);
    const receipt = (
      await query('SELECT id FROM receipts WHERE sale_id=$1 ORDER BY id LIMIT 1', [created.sale_id])
    ).rows[0];
    await query('UPDATE receipts SET sale_document_id=$2 WHERE id=$1', [receipt.id, document.id]);
    return { ...created, receipt_id: receipt.id, document_id: document.id };
  });
}
export async function revisionPreview(staff: Staff, sale: number, body: unknown) {
  await assertAccess(staff, sale);
  const p = saleRevisionSchema.parse(body);
  if (p.include_overdue && !['admin', 'manager'].includes(staff.role))
    throw new HttpError(403, 'FORBIDDEN', 'Only an admin or manager may move overdue payments');
  const additional =
    p.additional_discount_amount ??
    (await query('SELECT additional_discount_amount FROM sales WHERE id=$1', [sale])).rows[0]
      .additional_discount_amount;
  const result = (
    await query('SELECT fn_staged_revision_preview($1,$2,$3,$4::jsonb,$5) result', [
      sale,
      p.discount_pct,
      additional,
      JSON.stringify(p.plan),
      p.include_overdue,
    ])
  ).rows[0].result;
  if (result.expected_version !== p.expected_version)
    throw new HttpError(409, 'STALE_VERSION', 'Refresh this sale before editing');
  return {
    ...result,
    preview_token: fingerprint({ result, state: await saleState(sale), reason: p.reason }),
  };
}
export async function revise(staff: Staff, sale: number, body: unknown, key: unknown) {
  const p = saleRevisionSchema.parse(body);
  return command(staff, key, `sales/${sale}/revisions`, p, async () => {
    const current = await revisionPreview(staff, sale, p);
    checkPreview(current.preview_token, p.preview_token);
    return (
      await query('SELECT fn_apply_staged_revision($1,$2,$3,$4,$5::jsonb,$6,$7) result', [
        sale,
        p.expected_version,
        p.discount_pct,
        current.additional_discount_amount,
        JSON.stringify(p.plan),
        p.include_overdue,
        p.reason,
      ])
    ).rows[0].result;
  });
}
export async function versions(staff: Staff, sale: number, params: unknown) {
  await assertAccess(staff, sale);
  const p = pagination.parse(params);
  const total = (
    await query('SELECT count(*)::int total FROM sale_versions WHERE sale_id=$1', [sale])
  ).rows[0].total;
  const items = (
    await query(
      'SELECT v.*,u.name actor FROM sale_versions v LEFT JOIN users u ON u.id=v.actor_id WHERE sale_id=$1 ORDER BY version DESC LIMIT $2 OFFSET $3',
      [sale, p.pageSize, (p.page - 1) * p.pageSize],
    )
  ).rows;
  return { items, total, page: p.page, pageSize: p.pageSize };
}
