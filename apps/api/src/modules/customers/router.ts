import { Router } from 'express';
import { customerSchema, id, pagination } from '@aero-group/contracts';
import { endpoint, handler } from '../../http.js';
import { transaction } from '../../db.js';
import { currentSchedule } from '../sales/schedule.js';
import * as repository from './repository.js';
import * as service from './service.js';
const router = Router();
router.get(
  '/customers',
  endpoint((req) => repository.listCustomers(pagination.parse(req.query))),
);
router.post(
  '/customers',
  endpoint(
    (req) => repository.saveCustomer(undefined, customerSchema.parse(req.body), req.staff.id),
    201,
  ),
);
router.get(
  '/customers/:id',
  endpoint(async (req) => {
    const customerId = id.parse(req.params.id);
    return {
      customer: await service.customer(req.staff, customerId),
      summary: await repository.profileSummary(
        customerId,
        req.staff.role === 'officer' ? req.staff.id : null,
      ),
    };
  }),
);
router.get(
  '/customers/:id/schedule',
  handler(async (req, res) => {
    const customer = id.parse(req.params.id);
    const sale = req.query.sale_id === undefined ? undefined : id.parse(req.query.sale_id);
    const page = pagination.parse(req.query);
    res.json(
      await transaction(req.staff.id, () => currentSchedule(req.staff, customer, sale, page), true),
    );
  }),
);
router.patch(
  '/customers/:id',
  endpoint((req) =>
    service.edit(req.staff, id.parse(req.params.id), customerSchema.partial().parse(req.body)),
  ),
);
for (const kind of ['receipts', 'followups', 'reminders'] as const) {
  router.get(
    `/customers/:id/${kind}`,
    endpoint((req) =>
      repository.profileHistory(
        id.parse(req.params.id),
        req.staff.role === 'officer' ? req.staff.id : null,
        kind,
        pagination.parse(req.query),
      ),
    ),
  );
}
export default router;
