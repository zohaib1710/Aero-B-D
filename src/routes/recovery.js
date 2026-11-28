const router = require('express').Router();
const { z } = require('zod');
const { q } = require('../db');
const { asyncHandler, requireRole, assertSaleAccess } = require('../middleware');
const { runNightly, dispatchQueued } = require('../jobs');
const { send } = require('../services/messaging');

const mgr = requireRole('admin', 'manager');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// Officers see only their own customers; others may filter by officer
const officerScope = (req) => (req.user.role === 'officer' ? req.user.id : req.query.officer_id || null);

// Dashboard numbers: counts and amounts by status, by floor and by customer type
router.get('/recovery/dashboard', asyncHandler(async (req, res) => {
  const { rows } = await q('SELECT fn_dashboard($1, $2, $3) AS d', [req.query.floor_id || null, req.query.type_id || null, officerScope(req)]);
  res.json(rows[0].d);
}));

// The main list: every customer's sale with its recovery status (overdue first, worst first)
router.get('/recovery/customers', asyncHandler(async (req, res) => {
  const { rows } = await q(
    `SELECT * FROM v_sale_status
      WHERE ($1::text IS NULL OR status = $1) AND ($2::int IS NULL OR floor_id = $2) AND ($3::int IS NULL OR type_id = $3)
        AND ($4::int IS NULL OR officer_id = $4) AND ($5::text IS NULL OR customer ILIKE $5 OR shop_no ILIKE $5 OR phone ILIKE $5)
      ORDER BY CASE status WHEN 'overdue' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END, max_days_late DESC, next_due NULLS LAST, customer
      LIMIT 500`,
    [req.query.status || null, req.query.floor_id || null, req.query.type_id || null, officerScope(req), req.query.q ? `%${req.query.q}%` : null]);
  res.json(rows);
}));

// Alerts in three groups: pending (due soon), overdue, complete (recently paid in full)
router.get('/recovery/alerts', asyncHandler(async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 25, 200);
  const { rows } = await q(
    `SELECT a.* FROM v_alerts a JOIN sales s ON s.id = a.sale_id WHERE ($1::int IS NULL OR s.officer_id = $1)
      ORDER BY a.days_late DESC, a.due_date`, [officerScope(req)]);
  const group = (k) => rows.filter((r) => r.kind === k);
  const out = {};
  for (const k of ['overdue', 'pending', 'complete']) out[k] = { total: group(k).length, items: group(k).slice(0, limit) };
  res.json(out);
}));

router.post('/followups', asyncHandler(async (req, res) => {
  const f = z.object({ sale_id: z.number().int(), channel: z.enum(['call', 'visit', 'sms', 'whatsapp', 'note']), note: z.string().optional(),
    outcome: z.string().min(2), promise_date: date.optional(), promise_amount: z.number().positive().optional() }).parse(req.body);
  await assertSaleAccess(req.user, f.sale_id);
  const { rows } = await q('SELECT fn_log_followup($1,$2,$3,$4,$5,$6::date,$7) AS id',
    [f.sale_id, req.user.id, f.channel, f.note || null, f.outcome, f.promise_date || null, f.promise_amount || null]);
  res.status(201).json({ followup_id: rows[0].id });
}));

router.post('/fees/:id/waive', mgr, asyncHandler(async (req, res) => {
  const w = z.object({ amount: z.number().positive(), reason: z.string().min(3) }).parse(req.body);
  res.json({ remaining_fee: (await q('SELECT fn_waive_fee($1,$2,$3) AS r', [req.params.id, w.amount, w.reason])).rows[0].r });
}));

// Send a reminder now by SMS or WhatsApp for the oldest unpaid installment
router.post('/sales/:id/remind', asyncHandler(async (req, res) => {
  const { channel } = z.object({ channel: z.enum(['sms', 'whatsapp']) }).parse(req.body);
  await assertSaleAccess(req.user, req.params.id);
  const row = (await q(
    `SELECT i.id AS installment_id, fn_reminder_message(i.id) AS message, c.phone, c.whatsapp, c.opt_out
       FROM installments i JOIN sales s ON s.id = i.sale_id JOIN customers c ON c.id = s.customer_id
      WHERE i.sale_id = $1 AND i.paid_amount < i.amount ORDER BY i.due_date, i.seq LIMIT 1`, [req.params.id])).rows[0];
  if (!row) return res.status(400).json({ error: 'Nothing is unpaid on this sale' });
  if (row.opt_out) return res.status(400).json({ error: 'This customer has asked to stop messages' });
  // The nightly job may already have queued today's reminder: send that one now. Refuse only if it was already sent.
  const existing = (await q('SELECT id, status FROM reminders WHERE installment_id = $1 AND channel = $2 AND reminder_date = current_date', [row.installment_id, channel])).rows[0];
  if (existing && existing.status === 'sent') return res.status(409).json({ error: `A ${channel} reminder for this installment was already sent today` });
  const reminderId = existing ? existing.id : (await q(
    'INSERT INTO reminders(sale_id, installment_id, channel, reminder_date, message) VALUES ($1,$2,$3,current_date,$4) RETURNING id',
    [req.params.id, row.installment_id, channel, row.message])).rows[0].id;
  try {
    await send(channel, channel === 'whatsapp' ? row.whatsapp : row.phone, row.message);
    await q("UPDATE reminders SET status = 'sent', sent_at = now(), error = NULL WHERE id = $1", [reminderId]);
  } catch (e) {
    await q("UPDATE reminders SET status = 'failed', error = $2 WHERE id = $1", [reminderId, e.message]);
    return res.status(502).json({ error: e.message });
  }
  res.status(201).json({ sent: true, message: row.message });
}));

router.get('/reminders', mgr, asyncHandler(async (req, res) => res.json((await q(
  `SELECT r.*, c.name AS customer FROM reminders r JOIN sales s ON s.id = r.sale_id JOIN customers c ON c.id = s.customer_id
    WHERE ($1::text IS NULL OR r.status = $1) ORDER BY r.id DESC LIMIT 200`, [req.query.status || null])).rows)));

router.post('/jobs/nightly', mgr, asyncHandler(async (req, res) => {
  const { asof } = z.object({ asof: date.optional() }).parse(req.body || {});
  res.json(await runNightly(asof));
}));
router.post('/reminders/dispatch', mgr, asyncHandler(async (req, res) => res.json(await dispatchQueued())));

module.exports = router;
