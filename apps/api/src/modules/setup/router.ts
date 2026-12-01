import { Router } from 'express';
import { z } from 'zod';
import {
  id,
  floorSchema,
  typeSchema,
  shopSchema,
  pagination,
  positiveAmount,
  amount,
} from '@aero-group/contracts';
import { endpoint, requireRoles, HttpError } from '../../http.js';
import { query, financialLock } from '../../db.js';
const router = Router(),
  managers = requireRoles('admin', 'manager');
router.get(
  '/inventory/floors',
  endpoint(async () => (await query('SELECT * FROM v_floor_sales')).rows),
);
router.get(
  '/shops/:id/rate-history',
  endpoint(async (req) => {
    const p = pagination.parse(req.query),
      record = id.parse(req.params.id);
    return {
      items: (
        await query(
          'SELECT h.*,u.name actor FROM shop_rate_history h LEFT JOIN users u ON u.id=h.actor_id WHERE shop_id=$1 ORDER BY h.id DESC LIMIT $2 OFFSET $3',
          [record, p.pageSize, (p.page - 1) * p.pageSize],
        )
      ).rows,
      total: (
        await query('SELECT count(*)::int total FROM shop_rate_history WHERE shop_id=$1', [record])
      ).rows[0].total,
      page: p.page,
      pageSize: p.pageSize,
    };
  }),
);
async function update(
  table: 'floors' | 'customer_types' | 'shops' | 'settings',
  record: number | string,
  data: Record<string, unknown>,
) {
  const keys = Object.keys(data);
  if (!keys.length) throw new HttpError(400, 'EMPTY_UPDATE', 'No fields were supplied');
  const row = (
    await query(
      `UPDATE ${table} SET ${keys.map((k, i) => `${k}=$${i + 2}`).join(',')} WHERE ${table === 'settings' ? 'key' : 'id'}=$1 RETURNING *`,
      [record, ...keys.map((k) => data[k])],
    )
  ).rows[0];
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Record not found');
  return row;
}
router.get(
  '/lookups',
  endpoint(async () => ({
    floors: (await query('SELECT * FROM floors ORDER BY sort_order,id')).rows,
    types: (
      await query(
        `SELECT t.*,EXISTS(SELECT 1 FROM tenant_discount_policy_types p WHERE p.type_id=t.id) tenant_discounted
           FROM customer_types t ORDER BY t.id`,
      )
    ).rows,
    officers: (
      await query("SELECT id,name FROM users WHERE role='officer' AND active ORDER BY name")
    ).rows,
  })),
);
router.get(
  '/floors',
  endpoint(async () => (await query('SELECT * FROM floors ORDER BY sort_order,id')).rows),
);
router.post(
  '/floors',
  managers,
  endpoint(async (req) => {
    const f = floorSchema.parse(req.body);
    return (
      await query('INSERT INTO floors(code,name,sort_order) VALUES($1,$2,$3) RETURNING *', [
        f.code,
        f.name,
        f.sort_order,
      ])
    ).rows[0];
  }, 201),
);
router.patch(
  '/floors/:id',
  managers,
  endpoint((req) =>
    update('floors', id.parse(req.params.id), floorSchema.partial().parse(req.body)),
  ),
);
router.get(
  '/customer-types',
  endpoint(
    async () =>
      (
        await query(
          'SELECT t.*,(SELECT count(*)::int FROM customers c WHERE c.type_id=t.id) customers FROM customer_types t ORDER BY t.id',
        )
      ).rows,
  ),
);
router.post(
  '/customer-types',
  managers,
  endpoint(async (req) => {
    const t = typeSchema.parse(req.body);
    await query('LOCK TABLE customer_types IN SHARE ROW EXCLUSIVE MODE');
    return (
      await query(
        'INSERT INTO customer_types(name,description,grace_days,late_fee_pct_month) VALUES($1,$2,$3,$4) RETURNING *',
        [t.name, t.description ?? null, t.grace_days ?? null, t.late_fee_pct_month ?? null],
      )
    ).rows[0];
  }, 201),
);
router.patch(
  '/customer-types/:id',
  managers,
  endpoint((req) =>
    update('customer_types', id.parse(req.params.id), typeSchema.partial().parse(req.body)),
  ),
);
router.delete(
  '/customer-types/:id',
  managers,
  endpoint(async (req) => ({
    deleted:
      (await query('DELETE FROM customer_types WHERE id=$1', [id.parse(req.params.id)]))
        .rowCount === 1,
  })),
);
router.get(
  '/shops',
  endpoint(async (req) => {
    const p = pagination.parse(req.query);
    const f = z
      .object({
        floor_id: id.optional(),
        status: z.enum(['available', 'booked', 'sold']).optional(),
      })
      .parse(req.query);
    const params = [f.floor_id || null, f.status || null, `%${p.q}%`];
    const where =
      '($1::int IS NULL OR s.floor_id=$1) AND ($2::text IS NULL OR s.status=$2) AND s.shop_no ILIKE $3';
    const total = (await query(`SELECT count(*)::int total FROM shops s WHERE ${where}`, params))
      .rows[0].total;
    const items = (
      await query(
        `SELECT s.*,f.name floor,round(s.area_sqft*s.rate_per_sqft) list_price FROM shops s JOIN floors f ON f.id=s.floor_id WHERE ${where} ORDER BY f.sort_order,s.shop_no,s.id LIMIT $4 OFFSET $5`,
        [...params, p.pageSize, (p.page - 1) * p.pageSize],
      )
    ).rows;
    return { items, total, page: p.page, pageSize: p.pageSize };
  }),
);
router.post(
  '/shops',
  managers,
  endpoint(async (req) => {
    const s = shopSchema.parse(req.body);
    return (
      await query(
        'INSERT INTO shops(shop_no,floor_id,area_sqft,rate_per_sqft,is_corner,corner_premium_pct,dimensions,is_road_facing) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',
        [
          s.shop_no,
          s.floor_id,
          s.area_sqft,
          s.rate_per_sqft,
          s.is_corner ?? null,
          s.corner_premium_pct ?? 10,
          s.dimensions ?? null,
          s.is_road_facing ?? null,
        ],
      )
    ).rows[0];
  }, 201),
);
router.post(
  '/shops/bulk',
  managers,
  endpoint(async (req) => {
    const b = z
      .object({
        floor_id: id,
        start: z.coerce.number().int().min(1),
        count: z.coerce.number().int().min(1).max(100),
        area_sqft: positiveAmount,
        rate_per_sqft: amount,
      })
      .parse(req.body);
    const f = (await query('SELECT code FROM floors WHERE id=$1', [b.floor_id])).rows[0];
    if (!f) throw new HttpError(404, 'NOT_FOUND', 'Floor not found');
    const items = (
      await query(
        "INSERT INTO shops(shop_no,floor_id,area_sqft,rate_per_sqft) SELECT $1||'-'||lpad(n::text,2,'0'),$2,$3,$4 FROM generate_series($5::int,$5::int+$6::int-1) n RETURNING *",
        [f.code, b.floor_id, b.area_sqft, b.rate_per_sqft, b.start, b.count],
      )
    ).rows;
    return { created: items.length, items };
  }, 201),
);
router.patch(
  '/shops/:id',
  managers,
  endpoint(async (req) => {
    const record = id.parse(req.params.id);
    const d = shopSchema.omit({ shop_no: true }).partial().parse(req.body);
    await financialLock();
    const s = (await query('SELECT status FROM shops WHERE id=$1 FOR UPDATE', [record])).rows[0];
    if (!s) throw new HttpError(404, 'NOT_FOUND', 'Shop not found');
    if (
      s.status !== 'available' &&
      Object.keys(d).some(
        (k) =>
          ![
            'rate_per_sqft',
            'is_corner',
            'corner_premium_pct',
            'dimensions',
            'is_road_facing',
          ].includes(k),
      )
    )
      throw new HttpError(400, 'SHOP_BOOKED', 'Only available shops can be edited');
    if (
      Object.keys(d).some((k) =>
        [
          'rate_per_sqft',
          'is_corner',
          'corner_premium_pct',
          'dimensions',
          'is_road_facing',
        ].includes(k),
      )
    ) {
      const reason = z.string().trim().min(3).max(1000).parse(req.body.reason);
      await query("SELECT set_config('app.change_reason',$1,true)", [reason]);
    }
    return update('shops', record, d);
  }),
);
router.get(
  '/settings',
  managers,
  endpoint(
    async () =>
      (
        await query(
          "SELECT * FROM settings WHERE key NOT IN ('min_booking_pct','max_discount_pct_no_approval') ORDER BY key",
        )
      ).rows,
  ),
);
router.put(
  '/settings/:key',
  managers,
  endpoint((req) => {
    if (['min_booking_pct', 'max_discount_pct_no_approval'].includes(String(req.params.key)))
      throw new HttpError(
        400,
        'LEGACY_SETTING',
        'Booking minimums and discount approval limits no longer apply to flexible sales',
      );
    const { value } = z
      .object({
        value: z
          .union([z.string().max(40), z.number()])
          .refine(
            (v) => v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0,
            'Enter a finite non-negative number',
          )
          .transform(String),
      })
      .parse(req.body);
    return update('settings', z.string().max(100).parse(req.params.key), { value });
  }),
);
router.get(
  '/document-pricing-settings',
  endpoint(async () => (await query('SELECT * FROM document_pricing_settings WHERE id')).rows[0]),
);
router.put(
  '/document-pricing-settings',
  managers,
  endpoint(async (req) => {
    const p = z
      .object({
        road_facing_direction: z.enum(['premium', 'discount']),
        road_facing_pct: z.coerce.number().min(0).max(100),
      })
      .strict()
      .parse(req.body);
    return (
      await query(
        'UPDATE document_pricing_settings SET road_facing_direction=$1,road_facing_pct=round($2::numeric*2)/2 WHERE id RETURNING *',
        [p.road_facing_direction, p.road_facing_pct],
      )
    ).rows[0];
  }),
);
export default router;
