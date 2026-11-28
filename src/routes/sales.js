const router = require('express').Router();
const { z } = require('zod');
const { q } = require('../db');
const { asyncHandler, requireRole, assertSaleAccess } = require('../middleware');

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const planSchema = z.object({
  shop_id: z.number().int(),
  discount_pct: z.number().min(0).max(100).default(0),
  booking_amount: z.number().positive().optional(),
  installments: z.number().int().min(1).max(240).default(12),
  first_due: date,
  freq_months: z.number().int().min(1).default(1),
  possession_amount: z.number().min(0).default(0),
  possession_date: date.optional(),
});

// Live preview for the sale form: price, minimum booking and the exact schedule that will be saved
router.post('/sales/preview', asyncHandler(async (req, res) => {
  const p = planSchema.parse(req.body);
  const price = (await q('SELECT * FROM fn_price($1, $2)', [p.shop_id, p.discount_pct])).rows[0];
  const maxNoApproval = Number((await q("SELECT value FROM settings WHERE key = 'max_discount_pct_no_approval'")).rows[0].value);
  const booking = p.booking_amount ?? price.min_booking;
  const schedule = (await q('SELECT seq, kind, due_date, amount FROM fn_build_schedule($1,$2,$3,$4::date,$5,$6,$7::date)',
    [price.net_price, booking, p.installments, p.first_due, p.freq_months, p.possession_amount, p.possession_date || null])).rows;
  res.json({ ...price, booking_amount: booking, needs_approval: p.discount_pct > maxNoApproval, max_discount_no_approval: maxNoApproval, schedule });
}));

router.post('/sales', requireRole('admin', 'manager', 'officer'), asyncHandler(async (req, res) => {
  const p = planSchema.extend({ customer_id: z.number().int(), officer_id: z.number().int().optional(), booking_amount: z.number().positive() }).parse(req.body);
  const isManager = ['admin', 'manager'].includes(req.user.role);
  const officer = req.user.role === 'officer' ? req.user.id : (p.officer_id || req.user.id);
  const { rows } = await q('SELECT fn_create_sale($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11::date) AS id',
    [p.customer_id, p.shop_id, officer, p.discount_pct, isManager, p.booking_amount, p.installments, p.first_due, p.freq_months, p.possession_amount, p.possession_date || null]);
  res.status(201).json({ sale_id: rows[0].id });
}));

// Everything about one sale: summary, schedule with status, receipts, follow-ups, reminders
router.get('/sales/:id', asyncHandler(async (req, res) => {
  await assertSaleAccess(req.user, req.params.id);
  const id = req.params.id;
  const [sale, schedule, receipts, followups, reminders] = await Promise.all([
    q('SELECT * FROM v_sale_status WHERE sale_id = $1', [id]),
    q('SELECT * FROM v_installment_status WHERE sale_id = $1 ORDER BY seq', [id]),
    q('SELECT id, received_on, amount, mode, cheque_no, cheque_status, is_reversed, reversal_reason, unallocated FROM receipts WHERE sale_id = $1 ORDER BY received_on DESC, id DESC', [id]),
    q('SELECT f.*, u.name AS officer FROM followups f JOIN users u ON u.id = f.officer_id WHERE f.sale_id = $1 ORDER BY f.id DESC', [id]),
    q('SELECT id, channel, reminder_date, message, status FROM reminders WHERE sale_id = $1 ORDER BY id DESC LIMIT 20', [id]),
  ]);
  if (!sale.rows.length) return res.status(404).json({ error: 'Sale not found' });
  res.json({ sale: sale.rows[0], schedule: schedule.rows, receipts: receipts.rows, followups: followups.rows, reminders: reminders.rows });
}));

router.post('/sales/:id/cancel', requireRole('admin', 'manager'), asyncHandler(async (req, res) => {
  const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
  await q('SELECT fn_cancel_sale($1, $2)', [req.params.id, reason]);
  res.json({ cancelled: true });
}));

module.exports = router;
