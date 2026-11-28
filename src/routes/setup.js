// Setup: floors, customer types (max 3), shops, settings
const router = require('express').Router();
const { z } = require('zod');
const { q, updateRow } = require('../db');
const { asyncHandler, requireRole } = require('../middleware');

const mgr = requireRole('admin', 'manager');

// ---- Floors (Basement to 5th floor) ----
router.get('/floors', asyncHandler(async (req, res) => res.json((await q(
  `SELECT f.*, (SELECT count(*)::int FROM shops s WHERE s.floor_id = f.id) AS shops FROM floors f ORDER BY sort_order`)).rows)));

const floorSchema = z.object({ code: z.string().min(1).max(5), name: z.string().min(2), sort_order: z.number().int() });
router.post('/floors', mgr, asyncHandler(async (req, res) => {
  const f = floorSchema.parse(req.body);
  res.status(201).json((await q('INSERT INTO floors(code, name, sort_order) VALUES ($1,$2,$3) RETURNING *', [f.code, f.name, f.sort_order])).rows[0]);
}));
router.patch('/floors/:id', mgr, asyncHandler(async (req, res) => res.json(await updateRow('floors', req.params.id, floorSchema.partial().parse(req.body)))));

// ---- Customer types: a maximum of three. Each may override grace days and late fee rate. ----
router.get('/customer-types', asyncHandler(async (req, res) => res.json((await q(
  `SELECT t.*, (SELECT count(*)::int FROM customers c WHERE c.type_id = t.id) AS customers FROM customer_types t ORDER BY id`)).rows)));

const typeSchema = z.object({
  name: z.string().min(2), description: z.string().nullable().optional(),
  grace_days: z.number().int().min(0).nullable().optional(),
  late_fee_pct_month: z.number().min(0).max(100).nullable().optional(),
});
router.post('/customer-types', mgr, asyncHandler(async (req, res) => {
  const t = typeSchema.parse(req.body);
  res.status(201).json((await q('INSERT INTO customer_types(name, description, grace_days, late_fee_pct_month) VALUES ($1,$2,$3,$4) RETURNING *',
    [t.name, t.description ?? null, t.grace_days ?? null, t.late_fee_pct_month ?? null])).rows[0]);
}));
router.patch('/customer-types/:id', mgr, asyncHandler(async (req, res) => res.json(await updateRow('customer_types', req.params.id, typeSchema.partial().parse(req.body)))));
router.delete('/customer-types/:id', mgr, asyncHandler(async (req, res) => {
  const r = await q('DELETE FROM customer_types WHERE id = $1', [req.params.id]);   // fails if customers use it
  res.json({ deleted: r.rowCount === 1 });
}));

// ---- Shops ----
router.get('/shops', asyncHandler(async (req, res) => res.json((await q(
  `SELECT s.*, f.name AS floor, f.code AS floor_code, round(s.area_sqft * s.rate_per_sqft) AS list_price
     FROM shops s JOIN floors f ON f.id = s.floor_id
    WHERE ($1::int IS NULL OR s.floor_id = $1) AND ($2::text IS NULL OR s.status = $2) ORDER BY f.sort_order, s.shop_no`,
  [req.query.floor_id || null, req.query.status || null])).rows)));

router.post('/shops', mgr, asyncHandler(async (req, res) => {
  const s = z.object({ shop_no: z.string().min(1), floor_id: z.number().int(), area_sqft: z.number().positive(), rate_per_sqft: z.number().min(0) }).parse(req.body);
  res.status(201).json((await q('INSERT INTO shops(shop_no, floor_id, area_sqft, rate_per_sqft) VALUES ($1,$2,$3,$4) RETURNING *', [s.shop_no, s.floor_id, s.area_sqft, s.rate_per_sqft])).rows[0]);
}));

// Create many shops on one floor at once: B-04, B-05, ...
router.post('/shops/bulk', mgr, asyncHandler(async (req, res) => {
  const b = z.object({ floor_id: z.number().int(), start: z.number().int().min(1), count: z.number().int().min(1).max(100),
    area_sqft: z.number().positive(), rate_per_sqft: z.number().min(0) }).parse(req.body);
  const floor = (await q('SELECT code FROM floors WHERE id = $1', [b.floor_id])).rows[0];
  if (!floor) return res.status(404).json({ error: 'Floor not found' });
  const { rows } = await q(
    `INSERT INTO shops(shop_no, floor_id, area_sqft, rate_per_sqft)
     SELECT $1 || '-' || lpad(n::text, 2, '0'), $2, $3, $4 FROM generate_series($5::int, $5::int + $6::int - 1) n RETURNING *`,
    [floor.code, b.floor_id, b.area_sqft, b.rate_per_sqft, b.start, b.count]);
  res.status(201).json({ created: rows.length, shops: rows });
}));

// Area and rate can be changed only while a shop is unsold
router.patch('/shops/:id', mgr, asyncHandler(async (req, res) => {
  const d = z.object({ area_sqft: z.number().positive().optional(), rate_per_sqft: z.number().min(0).optional(), floor_id: z.number().int().optional() }).parse(req.body);
  const cur = (await q('SELECT status FROM shops WHERE id = $1', [req.params.id])).rows[0];
  if (!cur) return res.status(404).json({ error: 'Shop not found' });
  if (cur.status !== 'available') return res.status(400).json({ error: 'A booked or sold shop cannot be edited' });
  res.json(await updateRow('shops', req.params.id, d));
}));

// ---- Settings (grace days, late fee rate, alert windows) ----
router.get('/settings', asyncHandler(async (req, res) => res.json((await q('SELECT * FROM settings ORDER BY key')).rows)));
router.put('/settings/:key', mgr, asyncHandler(async (req, res) => {
  const { value } = z.object({ value: z.union([z.number(), z.string()]).transform(String) }).parse(req.body);
  if (Number.isNaN(Number(value)) || Number(value) < 0) return res.status(400).json({ error: 'Value must be a number of zero or more' });
  const r = await q('UPDATE settings SET value = $2 WHERE key = $1 RETURNING *', [req.params.key, value]);
  if (!r.rowCount) return res.status(404).json({ error: 'Setting not found' });
  res.json(r.rows[0]);
}));

router.get('/officers', asyncHandler(async (req, res) => res.json((await q("SELECT id, name FROM users WHERE role = 'officer' AND active ORDER BY name")).rows)));

module.exports = router;
