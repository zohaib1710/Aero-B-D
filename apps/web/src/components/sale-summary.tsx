import { useEffect, useRef, type ReactNode } from 'react';
import {
  applicationOptionalFields,
  fieldName,
  type ApplicationDetails,
  type Customer,
  type FlexiblePreview,
  type InstrumentDetails,
} from '@aero-group/contracts';
import { day, money, percent } from '@/lib/utils';

export type SummaryShop = {
  shop_no: string;
  floor: string;
  rate_per_sqft: string;
  area_sqft?: string;
  dimensions?: string | null;
  is_corner?: boolean | null;
  is_road_facing?: boolean | null;
};
type Row = [label: string, value: ReactNode];
const EMPTY = 'Not entered yet';
const yesNo = (v?: boolean | null) => (v === true ? 'Yes' : v === false ? 'No' : 'Not set');
const methods: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank transfer',
  cheque: 'Cheque',
  mom: 'MoM',
};

function Group({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">{title}</h3>
      <dl className="sale-facts">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={value ? undefined : 'muted'}>{value || EMPTY}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// Keep the line that just changed in view, scrolling only the side panel (never the page).
function useShowLatestChange() {
  const ref = useRef<HTMLElement>(null),
    seen = useRef(new Map<string, string>());
  useEffect(() => {
    let changed: Element | undefined;
    ref.current?.querySelectorAll('dd').forEach((dd) => {
      const key = dd.previousElementSibling?.textContent || '',
        value = dd.textContent || '';
      if (seen.current.has(key) && seen.current.get(key) !== value && value !== EMPTY)
        changed ??= dd;
      seen.current.set(key, value);
    });
    const panel = ref.current?.parentElement;
    if (!changed || !panel || panel.scrollHeight <= panel.clientHeight) return;
    const row = changed.getBoundingClientRect(),
      view = panel.getBoundingClientRect();
    if (row.top < view.top || row.bottom > view.bottom)
      panel.scrollTop += row.top - view.top - view.height / 3;
  });
  return ref;
}

export function SaleSummary(p: {
  customer?: Customer;
  shop?: SummaryShop;
  officer: string;
  special: boolean;
  bookingDate: string;
  pastDate: boolean;
  historicalRate?: string;
  backdateReason: string;
  applicationPlace: string;
  nominee?: { name: string; cnic: string; relationship: string };
  quote?: FlexiblePreview;
  additional: string;
  bookingAmount: string;
  method: string;
  reference: string;
  instrument: InstrumentDetails;
  notes: string;
  paymentNote: string;
}) {
  const ref = useShowLatestChange();
  const c = p.customer,
    details: ApplicationDetails = c?.application_details || {},
    na = (key: string) => (details.not_applicable as string[] | undefined)?.includes(key),
    profile = (key: (typeof applicationOptionalFields)[number]) =>
      na(key) ? 'Not applicable' : details.values?.[key];
  const extra = applicationOptionalFields
    .filter((f) => f !== 'email' && f !== 'postal_address' && !f.startsWith('nominee_'))
    .filter((f) => profile(f))
    .map((f): Row => [fieldName([f]), profile(f)]);
  const instrumentValue = (key: 'bank' | 'branch' | 'instrument_date') =>
    p.instrument.not_applicable.includes(key)
      ? 'Not applicable'
      : key === 'instrument_date' && p.instrument[key]
        ? day(p.instrument[key])
        : p.instrument[key];
  const amount = (v: unknown) => (v === undefined || v === null || v === '' ? '' : money(v));
  return (
    <section ref={ref} className="panel space-y-5" aria-label="Sale summary">
      <h2>Sale summary</h2>
      <p className="muted text-sm">This updates as you fill in the form.</p>
      <Group
        title="Customer"
        rows={
          c
            ? [
                ['Name', c.name],
                ['Customer type', c.customer_type],
                ['CNIC', c.cnic],
                ['Phone', c.phone],
                ['WhatsApp', c.whatsapp],
                ['Email', na('email') ? 'Not applicable' : c.email],
                ['Father’s / husband’s name', details.father_husband_name],
                ['Nationality', details.nationality],
                ['Address', c.address],
                ['Residential address', details.residential_address],
                [
                  'Postal address',
                  details.postal_same_as_residential
                    ? 'Same as residential address'
                    : profile('postal_address'),
                ],
                ...extra,
              ]
            : [['Name', '']]
        }
      />
      <Group
        title={p.nominee ? 'Nominee (this sale only)' : 'Nominee (from customer profile)'}
        rows={[
          ['Nominee name', p.nominee ? p.nominee.name : profile('nominee_name')],
          ['Nominee CNIC', p.nominee ? p.nominee.cnic : profile('nominee_cnic')],
          ['Relationship', p.nominee ? p.nominee.relationship : profile('nominee_relationship')],
        ]}
      />
      <Group
        title="Property"
        rows={
          p.shop
            ? [
                ['Shop', p.shop.shop_no],
                ['Floor', p.shop.floor],
                ['Area (sq ft)', p.shop.area_sqft ? String(Number(p.shop.area_sqft)) : ''],
                ['Size', p.shop.dimensions || 'Not set'],
                ['Rate per sq ft', amount(p.historicalRate ?? p.shop.rate_per_sqft)],
                ['Corner shop', yesNo(p.shop.is_corner)],
                ['Road facing', yesNo(p.shop.is_road_facing)],
              ]
            : [['Shop', '']]
        }
      />
      <Group
        title="Sale details"
        rows={[
          ['Sale type', p.special ? 'Special sale' : 'Standard sale'],
          ['Booking date', p.bookingDate ? day(p.bookingDate) : ''],
          ...(p.pastDate ? [['Reason for past date', p.backdateReason] as Row] : []),
          ['Application place', p.applicationPlace],
          ['Sales officer', p.officer],
        ]}
      />
      <Group
        title="Price"
        rows={[
          ['Property price', amount(p.quote?.list_price)],
          ['Discount', p.quote ? `${percent(p.quote.discount_pct)} of booking` : ''],
          ['Discount on booking', amount(p.quote?.percentage_discount_amount)],
          ['Additional discount', amount(p.quote ? p.additional : '')],
          ['Total discount', amount(p.quote?.discount_amount)],
          ['Corner premium', amount(p.quote ? (p.quote.corner_premium_amount ?? '0') : '')],
          ['Road-facing premium', amount(p.quote ? (p.quote.road_facing_amount ?? '0') : '')],
          ['Final price', amount(p.quote?.net_price)],
        ]}
      />
      <Group
        title="Booking payment"
        rows={[
          ['Booking amount', Number(p.bookingAmount) > 0 ? amount(p.bookingAmount) : ''],
          ['Customer pays now', amount(p.quote?.booking_payable)],
          ['Method', methods[p.method]],
          ...(p.method !== 'cash'
            ? ([
                ['Reference', p.reference],
                ['Bank', instrumentValue('bank')],
                ['Branch', instrumentValue('branch')],
                ['Cheque / transfer date', instrumentValue('instrument_date')],
              ] as Row[])
            : []),
          ['On account of', p.instrument.on_account_of],
          ...(p.notes ? [['Sale notes', p.notes] as Row] : []),
          ...(p.paymentNote ? [['Payment note', p.paymentNote] as Row] : []),
        ]}
      />
    </section>
  );
}
