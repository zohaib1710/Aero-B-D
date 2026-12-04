import { pagination, type Staff } from '@aero-group/contracts';
import { query } from '../../db.js';
import { HttpError } from '../../http.js';
import * as repository from './repository.js';
import { currentSchedule } from './schedule.js';
export async function detail(staff: Staff, id: number) {
  await repository.assertAccess(staff, id);
  const sale = (
    await query(
      'SELECT v.*,s.revision,s.application,s.road_facing_classification,s.road_facing_direction,s.road_facing_pct,s.road_facing_amount FROM v_sale_status v JOIN sales s ON s.id=v.sale_id WHERE sale_id=$1',
      [id],
    )
  ).rows[0];
  if (!sale)
    throw new HttpError(
      404,
      'SALE_CANCELLED',
      'This sale is cancelled, so there is nothing to follow up.',
    );
  const schedule = await currentSchedule(staff, sale.customer_id, id);
  return {
    sale,
    schedule: schedule.items,
    schedule_totals: schedule.totals,
    receipts: await repository.saleHistory(id, 'receipts', pagination.parse({})),
    followups: await repository.saleHistory(id, 'followups', pagination.parse({})),
    reminders: await repository.saleHistory(id, 'reminders', pagination.parse({})),
  };
}
