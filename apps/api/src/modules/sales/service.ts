import { pagination, type Staff } from '@aero-group/contracts';
import { query } from '../../db.js';
import { HttpError } from '../../http.js';
import * as repository from './repository.js';
export async function detail(staff: Staff, id: number) {
  await repository.assertAccess(staff, id);
  const sale = (
    await query(
      'SELECT v.*,s.revision FROM v_sale_status v JOIN sales s ON s.id=v.sale_id WHERE sale_id=$1',
      [id],
    )
  ).rows[0];
  if (!sale)
    throw new HttpError(
      404,
      'SALE_CANCELLED',
      'This sale is cancelled and has left the recovery list',
    );
  return {
    sale,
    schedule: (
      await query(
        'SELECT v.* FROM v_installment_status v JOIN installments i ON i.id=v.installment_id WHERE v.sale_id=$1 AND (NOT i.retired OR v.unpaid>0 OR v.paid_amount>0 OR v.fee_due>0) ORDER BY due_date,seq',
        [id],
      )
    ).rows,
    receipts: await repository.saleHistory(id, 'receipts', pagination.parse({})),
    followups: await repository.saleHistory(id, 'followups', pagination.parse({})),
    reminders: await repository.saleHistory(id, 'reminders', pagination.parse({})),
  };
}
