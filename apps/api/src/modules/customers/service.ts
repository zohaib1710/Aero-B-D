import { canEditCustomer, type Staff } from '@aero-group/contracts';
import { HttpError } from '../../http.js';
import * as repository from './repository.js';
export async function customer(staff: Staff, id: number) {
  const c = await repository.findCustomer(id);
  if (!c) throw new HttpError(404, 'NOT_FOUND', 'Customer not found');
  return {
    ...c,
    can_edit: canEditCustomer(staff, c.created_by, await repository.assignedToCustomer(staff, id)),
  };
}
export async function edit(staff: Staff, id: number, data: Record<string, unknown>) {
  const c = await customer(staff, id);
  if (!c.can_edit) throw new HttpError(403, 'FORBIDDEN', 'You can edit only customers you handle');
  if (!Object.keys(data).length)
    throw new HttpError(400, 'EMPTY_UPDATE', 'No fields were supplied');
  return repository.saveCustomer(id, data, staff.id);
}
