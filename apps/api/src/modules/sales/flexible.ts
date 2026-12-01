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
  return (
    await query('SELECT * FROM fn_sale_price($1,$2,$3,$4)', [
      p.customer_id,
      p.shop_id,
      null,
      p.discount_pct ?? null,
    ])
  ).rows[0];
}

export async function preview(body: unknown) {
  const p = flexibleSalePlanSchema.parse(body);
  const price = (
    await query('SELECT * FROM fn_sale_price($1,$2,$3,$4)', [
      p.customer_id,
      p.shop_id,
      null,
      p.discount_pct ?? null,
    ])
  ).rows[0];
  const shop = (await query('SELECT status FROM shops WHERE id=$1', [p.shop_id])).rows[0];
  if (shop?.status !== 'available')
    throw new HttpError(409, 'SHOP_UNAVAILABLE', 'This shop is no longer available');
  if (Number(p.plan.booking_amount) <= 0)
    throw new HttpError(400, 'BOOKING_REQUIRED', 'Enter a positive booking amount');
  const plan = (
    await query('SELECT fn_simple_plan($1::numeric-$2::numeric,$2,$3,$4) plan', [
      price.net_price,
      p.plan.booking_amount,
      p.plan.period_months,
      p.plan.larger_installments,
    ])
  ).rows[0].plan;
  const schedule = (
    await query('SELECT seq,kind,due_date,amount::text FROM fn_flexible_schedule($1,$2::jsonb)', [
      price.net_price,
      JSON.stringify(plan),
    ])
  ).rows;
  const result = {
    ...price,
    net_price: price.net_price as string,
    policy_source: price.policy_id ? 'tenant_floor_policy' : 'manual',
    schedule,
    ...(
      await query(
        `SELECT ($1::numeric-$2::numeric)::text remaining_balance, round(($1::numeric-$2::numeric)/($3::int+CASE $4::text WHEN 'quarterly' THEN $3::int/3 WHEN 'semiannual' THEN $3::int/6 ELSE 0 END),2)::text ordinary_installment,
      (CASE WHEN ($4::text='quarterly' AND $3::int>=3) OR ($4::text='semiannual' AND $3::int>=6) THEN round(2*($1::numeric-$2::numeric)/($3::int+CASE $4::text WHEN 'quarterly' THEN $3::int/3 WHEN 'semiannual' THEN $3::int/6 ELSE 0 END),2) ELSE 0 END)::text larger_installment`,
        [price.net_price, p.plan.booking_amount, p.plan.period_months, p.plan.larger_installments],
      )
    ).rows[0],
  };
  return { ...result, preview_token: fingerprint(result) };
}
export async function create(staff: Staff, body: unknown, key: unknown) {
  const p = flexibleSaleSchema.parse(body);
  return command(staff, key, 'sales', p, async () => {
    await query('SELECT id FROM shops WHERE id=$1 FOR UPDATE', [p.shop_id]);
    const current = await preview({
      customer_id: p.customer_id,
      shop_id: p.shop_id,
      discount_pct: p.discount_pct,
      plan: p.plan,
    });
    checkPreview(current.preview_token, p.preview_token);
    const officer = staff.role === 'officer' ? staff.id : p.officer_id || staff.id;
    if (
      p.officer_id &&
      staff.role !== 'officer' &&
      !(await query("SELECT 1 FROM users WHERE id=$1 AND active AND role='officer'", [officer]))
        .rowCount
    )
      throw new HttpError(400, 'INVALID_OFFICER', 'Select an active sales officer');
    const row = (
      await query('SELECT fn_create_flexible_sale($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb) sale_id', [
        p.customer_id,
        p.shop_id,
        officer,
        null,
        p.discount_pct ?? null,
        JSON.stringify(
          (
            await query('SELECT fn_simple_plan($1::numeric-$2::numeric,$2,$3,$4) plan', [
              current.net_price,
              p.plan.booking_amount,
              p.plan.period_months,
              p.plan.larger_installments,
            ])
          ).rows[0].plan,
        ),
        JSON.stringify(p.payment),
      ])
    ).rows[0];
    return row;
  });
}
export async function revisionPreview(staff: Staff, sale: number, body: unknown) {
  await assertAccess(staff, sale);
  const p = saleRevisionSchema.parse(body);
  if (p.include_overdue && !['admin', 'manager'].includes(staff.role))
    throw new HttpError(403, 'FORBIDDEN', 'Only an admin or manager may move overdue payments');
  const result = (
    await query(
      `SELECT fn_revision_preview($1,(SELECT original_property_price FROM sales WHERE id=$1),$2,
      fn_simple_revision_plan($1,$2,$3::jsonb,$4),$4) result`,
      [sale, p.discount_pct, JSON.stringify(p.plan), p.include_overdue],
    )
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
      await query(
        `SELECT fn_apply_revision($1,$2,(SELECT original_property_price FROM sales WHERE id=$1),$3,
        fn_simple_revision_plan($1,$3,$4::jsonb,$5),$5,$6) result`,
        [
          sale,
          p.expected_version,
          p.discount_pct,
          JSON.stringify(p.plan),
          p.include_overdue,
          p.reason,
        ],
      )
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
