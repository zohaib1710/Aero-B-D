import { Router } from 'express';
import {
  id,
  pagination,
  reasonSchema,
  followupSchema,
  saleFilterSchema,
} from '@aero-group/contracts';
import { endpoint, requireRoles, handler } from '../../http.js';
import { query, financialLock, transaction } from '../../db.js';
import * as repository from './repository.js';
import * as service from './service.js';
import * as flexible from './flexible.js';
const router = Router();
router.post(
  '/sales/pricing',
  requireRoles('admin', 'manager', 'officer'),
  endpoint((req) => flexible.pricing(req.body)),
);
export const salesFilters = saleFilterSchema;
router.get(
  '/sales',
  endpoint((req) =>
    repository.saleList(pagination.parse(req.query), salesFilters.parse(req.query), req.staff),
  ),
);
router.post(
  '/sales/preview',
  requireRoles('admin', 'manager', 'officer'),
  endpoint((req) => flexible.preview(req.body)),
);
router.post(
  '/sales',
  requireRoles('admin', 'manager', 'officer'),
  endpoint((req) => flexible.create(req.staff, req.body, req.get('Idempotency-Key')), 201),
);
router.post(
  '/sales/:id/revisions/preview',
  requireRoles('admin', 'manager', 'officer'),
  endpoint((req) => flexible.revisionPreview(req.staff, id.parse(req.params.id), req.body)),
);
router.post(
  '/sales/:id/revisions',
  requireRoles('admin', 'manager', 'officer'),
  endpoint((req) =>
    flexible.revise(req.staff, id.parse(req.params.id), req.body, req.get('Idempotency-Key')),
  ),
);
router.get(
  '/sales/:id/versions',
  endpoint((req) => flexible.versions(req.staff, id.parse(req.params.id), req.query)),
);
router.get(
  '/sales/:id',
  handler(async (req, res) =>
    res.json(
      await transaction(
        req.staff.id,
        () => service.detail(req.staff, id.parse(req.params.id)),
        true,
      ),
    ),
  ),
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
