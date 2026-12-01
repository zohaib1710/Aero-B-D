import { Router } from 'express';
import { z } from 'zod';
import { receiptSchema, id, positiveAmount, reasonSchema, pagination } from '@aero-group/contracts';
import { endpoint, requireRoles } from '../../http.js';
import * as service from './service.js';
import * as workflow from './workflow.js';
const router = Router();
router.use('/receipts', requireRoles('admin', 'manager', 'accounts'));
router.get(
  '/receipts',
  endpoint((req) =>
    service.list(
      pagination.parse(req.query),
      z.enum(['pending', 'confirmed', 'rejected']).optional().parse(req.query.status),
    ),
  ),
);
router.post(
  '/receipts/preview',
  endpoint((req) => {
    return workflow.preview(req.staff, req.body);
  }),
);
router.post(
  '/receipts',
  endpoint(
    (req) =>
      workflow.record(req.staff, z.string().uuid().parse(req.get('Idempotency-Key')), req.body),
    201,
  ),
);
router.post(
  '/receipts/:id/clear',
  endpoint((req) =>
    workflow.decide(
      req.staff,
      id.parse(req.params.id),
      'confirm',
      req.body,
      req.get('Idempotency-Key'),
    ),
  ),
);
router.post(
  '/receipts/:id/bounce',
  endpoint((req) =>
    workflow.decide(
      req.staff,
      id.parse(req.params.id),
      'bounce',
      req.body,
      req.get('Idempotency-Key'),
    ),
  ),
);
router.post(
  '/receipts/:id/reverse',
  requireRoles('admin', 'manager'),
  endpoint((req) =>
    workflow.decide(
      req.staff,
      id.parse(req.params.id),
      'reverse',
      req.body,
      req.get('Idempotency-Key'),
    ),
  ),
);
router.post(
  '/receipts/:id/decision-preview',
  endpoint((req) => workflow.decisionPreview(req.staff, id.parse(req.params.id), req.body)),
);
router.post(
  '/receipts/:id/confirm',
  endpoint((req) =>
    workflow.decide(
      req.staff,
      id.parse(req.params.id),
      'confirm',
      req.body,
      req.get('Idempotency-Key'),
    ),
  ),
);
router.post(
  '/receipts/:id/reject',
  endpoint((req) =>
    workflow.reject(req.staff, id.parse(req.params.id), req.body, req.get('Idempotency-Key')),
  ),
);
router.post(
  '/fees/:id/waive',
  requireRoles('admin', 'manager'),
  endpoint((req) => {
    const r = reasonSchema.extend({ amount: positiveAmount }).parse(req.body);
    return service.waive(id.parse(req.params.id), r.amount, r.reason);
  }),
);
export default router;
