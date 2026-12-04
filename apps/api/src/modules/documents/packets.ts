import {
  applicationOptionalFields,
  applicationSaleSchema,
  fieldName,
  type ApplicationChecklist,
  type Staff,
} from '@aero-group/contracts';
import { query } from '../../db.js';
import { HttpError } from '../../http.js';
import { fingerprint, checkPreview, saleState } from '../sales/commands.js';
import { currentSchedule } from '../sales/schedule.js';
import { assertAccess } from '../sales/repository.js';

export async function agreedBooking(sale: number): Promise<string | null> {
  return (
    await query(
      `SELECT COALESCE(
    (SELECT plan->>'booking_amount' FROM sale_versions WHERE sale_id=$1 AND plan ? 'booking_amount' ORDER BY version LIMIT 1),
    (SELECT (SELECT r->>'amount' FROM jsonb_array_elements(v.schedule) r WHERE r->>'kind'='booking' LIMIT 1) FROM sale_versions v WHERE sale_id=$1 ORDER BY version LIMIT 1),
    (SELECT amount::text FROM installments WHERE sale_id=$1 AND kind='booking' ORDER BY id LIMIT 1)) amount`,
      [sale],
    )
  ).rows[0].amount;
}

export function applicationChecklist(
  customer: any,
  shop: any,
  application: any = { place: 'Karachi' },
): ApplicationChecklist {
  const missing: ApplicationChecklist['missing'] = [];
  const require = (
    value: unknown,
    field: string,
    label: string,
    editor: ApplicationChecklist['missing'][number]['editor'],
  ) => {
    if (!String(value ?? '').trim()) missing.push({ field, label, editor });
  };
  const a = customer.application_details || {};
  for (const [field, label] of [
    ['name', 'Full name'],
    ['cnic', 'CNIC / NICOP'],
    ['phone', 'Mobile number'],
  ])
    require(customer[field], field, label, 'customer');
  for (const [field, label] of [
    ['father_husband_name', 'Father’s / husband’s name'],
    ['nationality', 'Nationality'],
    ['residential_address', 'Residential address'],
  ])
    require(a[field], field, label, 'customer');
  for (const field of applicationOptionalFields) {
    if (field === 'postal_address' && a.postal_same_as_residential && a.residential_address)
      continue;
    if (field.startsWith('nominee_') && application.nominee_override) continue;
    const value = field === 'email' ? customer.email : a.values?.[field];
    if (!a.not_applicable?.includes(field))
      require(value, field, fieldName([field]) + ' (or tick “Not applicable”)', 'customer');
    else if (value?.trim())
      missing.push({
        field,
        label: fieldName([field]) + ': type a value or tick “Not applicable”, not both',
        editor: 'customer',
      });
  }
  if (customer.cnic && !/^\d{5}-\d{7}-\d$/.test(customer.cnic))
    missing.push({ field: 'cnic_format', label: 'Valid CNIC / NICOP', editor: 'customer' });
  const nominee = application.nominee_override?.cnic || a.values?.nominee_cnic;
  if (nominee && !/^\d{5}-\d{7}-\d$/.test(nominee))
    missing.push({
      field: 'nominee_cnic',
      label: 'Valid nominee CNIC / NICOP',
      editor: 'customer',
    });
  require(shop.dimensions, 'dimensions', 'Shop dimensions', 'inventory');
  require(application.place, 'place', 'Application place', 'sale');
  return { complete: !missing.length, missing };
}
export function checkInstrument(mode: string, details: any) {
  if (mode === 'cash') return;
  for (const field of ['bank', 'branch', 'instrument_date']) {
    const value = details?.[field],
      na = details?.not_applicable?.includes(field);
    if ((!value && !na) || (value && na))
      throw new HttpError(
        400,
        'INSTRUMENT_INCOMPLETE',
        `Enter the ${field.replaceAll('_', ' ')}, or tick “Not applicable”.`,
      );
  }
}
export async function newSaleReadiness(
  customer: number,
  shop: number,
  application: unknown,
  existing = false,
) {
  const c = (await query('SELECT * FROM customers WHERE id=$1 FOR SHARE', [customer])).rows[0];
  const sh = (await query('SELECT * FROM shops WHERE id=$1 FOR SHARE', [shop])).rows[0];
  if (!c || !sh) throw new HttpError(404, 'NOT_FOUND', 'Customer or shop not found');
  const company = (await query('SELECT * FROM business_profile WHERE id FOR SHARE')).rows[0];
  const floor = (await query('SELECT * FROM floors WHERE id=$1 FOR SHARE', [sh.floor_id])).rows[0];
  const customerType = (
    await query('SELECT * FROM customer_types WHERE id=$1 FOR SHARE', [c.type_id])
  ).rows[0];
  const particulars = applicationSaleSchema.parse(application || {});
  if (existing && !(application as { place?: string })?.place) particulars.place = '';
  const checklist = applicationChecklist(c, sh, particulars);
  const terms = // Terms versions are immutable. A row lock would unnecessarily require UPDATE
    // permission, which is deliberately revoked from the runtime role.
    (await query('SELECT id FROM terms_versions WHERE published ORDER BY id DESC LIMIT 1')).rows[0];
  if (!terms)
    checklist.missing.push({
      field: 'terms',
      label: 'Published terms and conditions',
      editor: 'terms',
    });
  checklist.complete = !checklist.missing.length;
  return {
    checklist,
    identity: fingerprint({ c, sh, terms, application, company, floor, customerType }),
  };
}
export function assertComplete(checklist: ApplicationChecklist) {
  if (!checklist.complete)
    throw new HttpError(
      400,
      'APPLICATION_INCOMPLETE',
      'Some application details are still missing: ' +
        checklist.missing.map((m) => m.label).join('; '),
    );
}
export async function packetPreview(staff: Staff, sale: number) {
  await assertAccess(staff, sale);
  const s = (await query('SELECT * FROM sales WHERE id=$1 FOR UPDATE', [sale])).rows[0];
  if (s.status === 'cancelled')
    throw new HttpError(400, 'SALE_CANCELLED', 'Cancelled sales retain their historical documents');
  const readiness = await newSaleReadiness(s.customer_id, s.shop_id, s.application, true);
  return {
    expected_version: s.revision,
    ...readiness.checklist,
    snapshot_token: fingerprint({ readiness, state: await saleState(sale) }),
  };
}
export async function issuePacket(
  staff: Staff,
  sale: number,
  expected: number,
  token?: string,
  initial = false,
) {
  const ready = await packetPreview(staff, sale);
  if (ready.expected_version !== expected)
    throw new HttpError(409, 'STALE_VERSION', 'Refresh the sale before issuing');
  if (!initial) checkPreview(ready.snapshot_token, token);
  assertComplete(ready);
  const row = (
    await query(
      `SELECT to_jsonb(s)||jsonb_build_object('list_price',s.list_price::text,'original_property_price',s.original_property_price::text,'net_price',s.net_price::text,'discount_pct',s.discount_pct::text,'additional_discount_amount',s.additional_discount_amount::text,'corner_premium_amount',s.corner_premium_amount::text,'corner_premium_pct',s.corner_premium_pct::text,'road_facing_amount',s.road_facing_amount::text,'road_facing_pct',s.road_facing_pct::text,'booking_gross',s.booking_gross::text,'pricing_rate',s.pricing_rate::text) sale,(to_jsonb(c)||jsonb_build_object('customer_type',(SELECT name FROM customer_types WHERE id=c.type_id))) customer,to_jsonb(sh)||jsonb_build_object('area_sqft',sh.area_sqft::text,'rate_per_sqft',sh.rate_per_sqft::text) shop,f.name floor FROM sales s JOIN customers c ON c.id=s.customer_id JOIN shops sh ON sh.id=s.shop_id JOIN floors f ON f.id=sh.floor_id WHERE s.id=$1`,
      [sale],
    )
  ).rows[0];
  const schedule = await currentSchedule(staff, row.customer.id, sale);
  const terms = (
    await query('SELECT * FROM terms_versions WHERE published ORDER BY id DESC LIMIT 1')
  ).rows[0];
  const snapshot = {
    ...row,
    agreed_booking_amount: await agreedBooking(sale),
    company: (await query('SELECT * FROM business_profile WHERE id')).rows[0],
    terms,
    schedule: schedule.items,
    totals: schedule.totals,
    template_version: 2,
    generated_at: new Date().toISOString(),
  };
  return (
    await query(
      'INSERT INTO sale_documents(sale_id,version,sale_revision,terms_id,snapshot,actor_id,template_version) VALUES($1,(SELECT COALESCE(max(version),0)+1 FROM sale_documents WHERE sale_id=$1),$2,$3,$4::jsonb,$5,2) RETURNING id,version',
      [sale, expected, terms.id, JSON.stringify(snapshot), staff.id],
    )
  ).rows[0];
}
