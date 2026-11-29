import { Router } from 'express';
import { z } from 'zod';
import { receiptSchema, id, positiveAmount, reasonSchema, pagination } from '@aero-group/contracts';
import { endpoint, requireRoles } from '../../http.js';
import * as service from './service.js';
const router = Router();
router.use('/receipts', requireRoles('admin', 'manager', 'accounts'));
router.get(
  '/receipts',
  endpoint((req) => service.list(pagination.parse(req.query))),
);
router.post(
  '/receipts/preview',
  endpoint((req) => {
    const r = z.object({ sale_id: id, amount: positiveAmount }).parse(req.body);
    return service.preview(r.sale_id, r.amount);
  }),
);
router.post(
  '/receipts',
  endpoint(
    (req) =>
      service.record(
        req.staff,
        z.string().uuid().parse(req.get('Idempotency-Key')),
        receiptSchema.parse(req.body),
      ),
    201,
  ),
);
router.post(
  '/receipts/:id/clear',
  endpoint((req) => service.clear(id.parse(req.params.id))),
);
router.post(
  '/receipts/:id/bounce',
  endpoint((req) =>
    service.reverse(id.parse(req.params.id), reasonSchema.parse(req.body).reason, true),
  ),
);
router.post(
  '/receipts/:id/reverse',
  requireRoles('admin', 'manager'),
  endpoint((req) =>
    service.reverse(id.parse(req.params.id), reasonSchema.parse(req.body).reason, false),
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
