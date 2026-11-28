const router = require('express').Router();
const { z } = require('zod');
const { q } = require('../db');
const { asyncHandler, requireRole } = require('../middleware');

const cashiers = requireRole('admin', 'manager', 'accounts');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// Shows how a payment would be applied (late fees first, then the oldest installment) before it is saved
router.post('/receipts/preview', cashiers, asyncHandler(async (req, res) => {
  const { sale_id, amount } = z.object({ sale_id: z.number().int(), amount: z.number().positive() }).parse(req.body);
  const lines = (await q('SELECT kind, label, due, applied FROM fn_preview_allocation($1, $2)', [sale_id, amount])).rows;
  const applied = lines.reduce((s, l) => s + l.applied, 0);
  res.json({ lines, applied, advance: Math.round((amount - applied) * 100) / 100 });
}));

router.post('/receipts', cashiers, asyncHandler(async (req, res) => {
  const r = z.object({ sale_id: z.number().int(), amount: z.number().positive(), mode: z.enum(['cash', 'cheque', 'bank']),
    cheque_no: z.string().optional(), received_on: date.optional() }).parse(req.body);
  const { rows } = await q('SELECT fn_record_receipt($1,$2,$3,$4,$5::date,$6) AS id', [r.sale_id, r.amount, r.mode, r.cheque_no || null, r.received_on || null, req.user.id]);
  const receipt = (await q('SELECT * FROM receipts WHERE id = $1', [rows[0].id])).rows[0];
  const status = (await q('SELECT status, balance FROM v_sale_status WHERE sale_id = $1', [r.sale_id])).rows[0];
  res.status(201).json({ receipt, sale_status: status });
}));

router.post('/receipts/:id/clear', cashiers, asyncHandler(async (req, res) => {
  const { rows } = await q('SELECT fn_clear_cheque($1) AS advance', [req.params.id]);
  res.json({ cleared: true, advance: rows[0].advance });
}));

router.post('/receipts/:id/bounce', cashiers, asyncHandler(async (req, res) => {
  const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
  await q('SELECT fn_reverse_receipt($1, $2, true)', [req.params.id, reason]);
  res.json({ bounced: true });
}));

router.post('/receipts/:id/reverse', requireRole('admin', 'manager'), asyncHandler(async (req, res) => {
  const { reason } = z.object({ reason: z.string().min(3) }).parse(req.body);
  await q('SELECT fn_reverse_receipt($1, $2, false)', [req.params.id, reason]);
  res.json({ reversed: true });
}));

module.exports = router;
