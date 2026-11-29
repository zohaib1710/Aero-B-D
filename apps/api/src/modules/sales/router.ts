import { Router } from 'express';
import { z } from 'zod';
import { id, pagination, reasonSchema, followupSchema } from '@aero-group/contracts';
import { endpoint, requireRoles } from '../../http.js';
import { query, financialLock } from '../../db.js';
import * as repository from './repository.js';
import * as service from './service.js';
const router = Router();
export const salesFilters = z.object({
  status: z.enum(['pending', 'overdue', 'complete']).optional(),
  floor_id: id.optional(),
  type_id: id.optional(),
  officer_id: id.optional(),
  customer_id: id.optional(),
});
router.get(
  '/sales',
  endpoint((req) =>
    repository.saleList(pagination.parse(req.query), salesFilters.parse(req.query), req.staff),
  ),
);
router.post(
  '/sales/preview',
  endpoint((req) => service.preview(req.body)),
);
router.post(
  '/sales',
  requireRoles('admin', 'manager', 'officer'),
  endpoint((req) => service.create(req.staff, req.body), 201),
);
router.get(
  '/sales/:id',
  endpoint((req) => service.detail(req.staff, id.parse(req.params.id))),
);
for (const kind of ['receipts', 'followups', 'reminders'] as const) {
  router.get(
    `/sales/:id/${kind}`,
    endpoint(async (req) => {
      const sale = id.parse(req.params.id);
      await repository.assertAccess(req.staff, sale);
      return repository.saleHistory(sale, kind, pagination.parse(req.query));
    }),
  );
}
router.post(
  '/sales/:id/cancel',
  requireRoles('admin', 'manager'),
  endpoint(async (req) => {
    const { reason } = reasonSchema.parse(req.body);
    await financialLock();
    await query('SELECT fn_cancel_sale($1,$2)', [id.parse(req.params.id), reason]);
    return { cancelled: true };
  }),
);
router.post(
  '/followups',
  endpoint(async (req) => {
    const f = followupSchema.parse(req.body);
    await repository.assertAccess(req.staff, f.sale_id);
    return (
      await query('SELECT fn_log_followup($1,$2,$3,$4,$5,$6::date,$7) followup_id', [
        f.sale_id,
        req.staff.id,
        f.channel,
        f.note || null,
        f.outcome,
        f.promise_date || null,
        f.promise_amount || null,
      ])
    ).rows[0];
  }, 201),
);
export default router;
