import type { Staff } from '@aero-group/contracts';
import { query } from '../../db.js';
import { HttpError } from '../../http.js';
import { assertAccess } from '../sales/repository.js';

export async function reminderPreview(staff: Staff, sale: number) {
  await assertAccess(staff, sale);
  const row = (
    await query(
      'SELECT i.id installment_id,fn_reminder_message(i.id) message,c.email,c.phone,c.whatsapp,c.opt_out,s.status FROM installments i JOIN sales s ON s.id=i.sale_id JOIN customers c ON c.id=s.customer_id WHERE i.sale_id=$1 AND i.paid_amount<i.amount AND i.due_date IS NOT NULL ORDER BY i.due_date,i.seq LIMIT 1',
      [sale],
    )
  ).rows[0];
  if (!row || row.status !== 'active')
    throw new HttpError(
      400,
      'NOTHING_UNPAID',
      'No dated unpaid obligations are available for a reminder on this active sale',
    );
  return row;
}
