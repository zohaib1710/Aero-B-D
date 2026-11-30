import type { SaleFilters, Staff } from '@aero-group/contracts';

// All dashboard readers select from v_sale_status before aggregating. Never
// apply user-supplied officer scope in place of an officer's trusted identity.
export function saleScope(staff: Staff, filters: SaleFilters) {
  return {
    args: [
      filters.status || null,
      filters.floor_id || null,
      filters.type_id || null,
      staff.role === 'officer' ? staff.id : filters.officer_id || null,
      filters.q ? `%${filters.q}%` : null,
      filters.customer_id || null,
    ],
    where: `($1::text IS NULL OR status=$1) AND ($2::int IS NULL OR floor_id=$2)
      AND ($3::int IS NULL OR type_id=$3) AND ($4::int IS NULL OR officer_id=$4)
      AND ($5::text IS NULL OR customer ILIKE $5 OR shop_no ILIKE $5 OR phone ILIKE $5)
      AND ($6::int IS NULL OR customer_id=$6)`,
  };
}
