import { Router } from 'express';
import { z } from 'zod';
import { id, pagination, saleFilterSchema } from '@aero-group/contracts';
import { endpoint, handler, requireRoles, HttpError } from '../../http.js';
import { query } from '../../db.js';
import { runNightly, dispatch } from './jobs.js';
import { reminderPreview } from './service.js';
import { recoveryInsights } from './insights.js';
import { dashboard, recoveryAlerts } from './dashboard.js';
const router = Router();
router.get(
  '/recovery/insights',
  endpoint((req) => {
    const f = saleFilterSchema.parse(req.query);
    return recoveryInsights(req.staff, f.floor_id, f.type_id, f.officer_id, f);
  }),
);
router.get(
  '/recovery/dashboard',
  endpoint((req) => dashboard(req.staff, saleFilterSchema.parse(req.query))),
);
router.get(
  '/recovery/alerts',
  endpoint((req) => recoveryAlerts(req.staff, saleFilterSchema.parse(req.query))),
);
router.post(
  '/sales/:id/remind',
  endpoint(async (req) => {
    const sale = id.parse(req.params.id);
    const { channel } = z.object({ channel: z.enum(['email', 'sms', 'whatsapp']) }).parse(req.body);
    const row = await reminderPreview(req.staff, sale);
    if (row.opt_out) throw new HttpError(400, 'OPTED_OUT', 'This customer has opted out');
    if (channel === 'email' && !row.email)
      throw new HttpError(400, 'EMAIL_MISSING', 'Add a customer email address first');
    const result = await query(
      'INSERT INTO reminders(sale_id,installment_id,channel,reminder_date,message,status,recipient) VALUES($1,$2,$3,current_date,$4,$5,$6) ON CONFLICT(installment_id,channel,reminder_date) DO NOTHING RETURNING *',
      [
        sale,
        row.installment_id,
        channel,
        row.message,
        channel === 'email' ? 'queued' : 'simulated',
        channel === 'email' ? row.email : null,
      ],
    );
    if (!result.rowCount)
      throw new HttpError(
        409,
        'ALREADY_QUEUED',
        'A reminder for this installment and channel already exists today',
      );
    return result.rows[0];
  }, 201),
);
router.get(
  '/sales/:id/reminder-preview',
  endpoint((req) => reminderPreview(req.staff, id.parse(req.params.id))),
);
router.get(
  '/reminders',
  requireRoles('admin', 'manager'),
  endpoint(async (req) => {
    const p = pagination.parse(req.query);
    const filter = z
      .enum(['queued', 'processing', 'sent', 'failed', 'skipped', 'simulated', 'uncertain'])
      .optional()
      .parse(req.query.status);
    const params = [filter || null, `%${p.q}%`];
    const where = '($1::text IS NULL OR r.status=$1) AND c.name ILIKE $2';
    const total = (
      await query(
        `SELECT count(*)::int total FROM reminders r JOIN sales s ON s.id=r.sale_id JOIN customers c ON c.id=s.customer_id WHERE ${where}`,
        params,
      )
    ).rows[0].total;
    const items = (
      await query(
        `SELECT r.*,c.name customer FROM reminders r JOIN sales s ON s.id=r.sale_id JOIN customers c ON c.id=s.customer_id WHERE ${where} ORDER BY r.id DESC LIMIT $3 OFFSET $4`,
        [...params, p.pageSize, (p.page - 1) * p.pageSize],
      )
    ).rows;
    return { items, total, page: p.page, pageSize: p.pageSize };
  }),
);
router.post(
  '/jobs/nightly',
  requireRoles('admin', 'manager'),
  handler(async (_req, res) => {
    res.json(await runNightly());
  }),
);
router.post(
  '/reminders/dispatch',
  requireRoles('admin', 'manager'),
  handler(async (_req, res) => {
    res.json(await dispatch());
  }),
);
export default router;
