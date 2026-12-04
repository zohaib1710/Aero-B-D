import { InstrumentFields, CompletenessChecklist } from '@/components/application-particulars';
import type { InstrumentDetails } from '@aero-group/contracts';
import { useRef, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  businessDate,
  applicationSaleSchema,
  type Customer,
  type Page,
  type Lookups,
  type FlexiblePreview,
  type StagedPlan,
  type SpecialPayment,
} from '@aero-group/contracts';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import {
  PageHeader,
  SearchBox,
  Loading,
  ErrorState,
  Money,
  useAction,
  Field,
} from '@/components/shared';
import { DiscountFields } from '@/components/discount-fields';
import { Decimal } from 'decimal.js';
import { StagePlanEditor, BookingFields, defaultStages, portion } from '@/components/staged-plan';
import { ManualSchedule, paymentsComplete } from '@/components/manual-schedule';
import { SchedulePreview } from '@/components/payment-plan';
import { SaleSummary, type SummaryShop } from '@/components/sale-summary';
import { api, params } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useSettled } from '@/lib/use-settled';
type Shop = SummaryShop & { id: number };
export default function FlexibleSale() {
  const [search] = useSearchParams(),
    navigate = useNavigate(),
    { user } = useSession();
  const [customer, setCustomer] = useState(search.get('customer_id') || ''),
    [shop, setShop] = useState(''),
    [officer, setOfficer] = useState(''),
    [term, setTerm] = useState(''),
    [shopTerm, setShopTerm] = useState(''),
    [floor, setFloor] = useState('');
  const [chosenShop, setChosenShop] = useState<Shop>(),
    [discount, setDiscount] = useState('10'),
    [additional, setAdditional] = useState('0'),
    [bookingDate, setBookingDate] = useState(businessDate()),
    [historicalRate, setHistoricalRate] = useState<string | undefined>(),
    [backdateReason, setBackdateReason] = useState(''),
    [notes, setNotes] = useState('');
  const [plan, setPlan] = useState<StagedPlan>(defaultStages),
    [bookingEntry, setBookingEntry] = useState<{ mode: 'percentage' | 'amount'; value: string }>({
      mode: 'percentage',
      value: '10',
    });
  const [special, setSpecial] = useState(false),
    [payments, setPayments] = useState<SpecialPayment[]>([]);
  const [method, setMethod] = useState('cash'),
    [reference, setReference] = useState(''),
    [paymentNote, setPaymentNote] = useState('');
  const [applicationPlace, setApplicationPlace] = useState('Karachi'),
    [nomineeOverride, setNomineeOverride] = useState(false),
    [nominee, setNominee] = useState({ name: '', cnic: '', relationship: '' });
  const [instrument, setInstrument] = useState<InstrumentDetails>({
    not_applicable: [],
    on_account_of: 'Booking',
  });
  const key = useRef({ body: '', key: crypto.randomUUID() });
  const lookups = useQuery({ queryKey: ['lookups'], queryFn: () => api<Lookups>('/lookups') });
  const customers = useQuery({
    queryKey: ['customer-search', term],
    queryFn: ({ signal }) =>
      api<Page<Customer>>('/customers?' + params({ q: term, pageSize: 100 }), { signal }),
  });
  const selected = useQuery({
    queryKey: ['customer', customer],
    queryFn: ({ signal }) => api<{ customer: Customer }>(`/customers/${customer}`, { signal }),
    enabled: !!customer,
  });
  const shops = useQuery({
    queryKey: ['available-shops', floor, shopTerm],
    queryFn: ({ signal }) =>
      api<Page<Shop>>(
        '/shops?' + params({ floor_id: floor, q: shopTerm, status: 'available', pageSize: 100 }),
        { signal },
      ),
  });
  const shopOptions = [...(shops.data?.items || [])];
  if (
    chosenShop &&
    chosenShop.id === Number(shop) &&
    !shopOptions.some((s) => s.id === chosenShop.id)
  )
    shopOptions.unshift(chosenShop);
  const options = [...(customers.data?.items || [])];
  if (selected.data && !options.some((c) => c.id === selected.data.customer.id))
    options.unshift(selected.data.customer);
  const currentShop = shopOptions.find((s) => s.id === Number(shop));
  const tenant = !!lookups.data?.types.find((t) => t.id === selected.data?.customer.type_id)
    ?.tenant_discounted;
  const past = bookingDate < businessDate(),
    discountReady = (tenant || discount.trim() !== '') && additional.trim() !== '';
  // The booking percentage is of the shop price, which is known before any discount.
  const lastQuote = useRef<{ key: string; data: FlexiblePreview }>(undefined);
  const quoteKey = `${customer}:${shop}`;
  const shopRate = past
    ? (historicalRate ?? currentShop?.rate_per_sqft)
    : currentShop?.rate_per_sqft;
  const listPrice =
    currentShop?.area_sqft && Number(shopRate) > 0
      ? new Decimal(currentShop.area_sqft).mul(shopRate!).toFixed(2)
      : lastQuote.current?.key === quoteKey
        ? lastQuote.current.data.list_price
        : undefined;
  const bookingAmount =
    bookingEntry.mode === 'percentage'
      ? listPrice
        ? portion(listPrice, bookingEntry.value)
        : ''
      : bookingEntry.value;
  const priceBody = {
    customer_id: Number(customer),
    shop_id: Number(shop),
    ...(!tenant ? { discount_pct: Number(discount) } : {}),
    additional_discount_amount: additional,
    booking_date: bookingDate,
    ...(Number(bookingAmount) > 0 ? { booking_amount: bookingAmount } : {}),
    ...(past ? { historical_rate: historicalRate ?? currentShop?.rate_per_sqft ?? '' } : {}),
  };
  const priceInput = useSettled(priceBody),
    priceCurrent = JSON.stringify(priceBody) === JSON.stringify(priceInput);
  const quote = useQuery({
    queryKey: ['sale-pricing', priceInput],
    queryFn: ({ signal }) =>
      api<FlexiblePreview>('/sales/pricing', { method: 'POST', body: priceInput, signal }),
    enabled: !!customer && !!shop && !!selected.data && discountReady && !!bookingDate,
    retry: false,
  });
  if (quote.data) lastQuote.current = { key: quoteKey, data: quote.data };
  // Keep the booking and plan fields on screen while a new price is being worked out.
  const shown =
    quote.data ?? (lastQuote.current?.key === quoteKey ? lastQuote.current.data : undefined);
  const received = shown?.booking_payable || '0';
  const actualPlan = special
    ? { booking_amount: bookingAmount, payments }
    : { ...plan, booking_amount: bookingAmount };
  const planReady = !special || paymentsComplete(payments);
  // Check particulars here so unfinished typing never reaches the server as an error.
  const particulars = applicationSaleSchema.safeParse({
    place: applicationPlace,
    ...(nomineeOverride ? { nominee_override: nominee } : {}),
  });
  const particularProblems = particulars.success ? [] : particulars.error.issues;
  const problemFor = (field: string) =>
    particularProblems.find((i) => i.path.at(-1) === field)?.message;
  const { booking_amount: _agreed, ...saleFields } = priceBody;
  const body = {
      ...saleFields,
      plan: actualPlan,
      application: {
        place: applicationPlace,
        ...(nomineeOverride ? { nominee_override: nominee } : {}),
      },
    },
    settled = useSettled(body),
    isCurrent = JSON.stringify(body) === JSON.stringify(settled) && priceCurrent;
  const preview = useQuery({
    queryKey: ['sale-preview', settled],
    queryFn: ({ signal }) =>
      api<FlexiblePreview>('/sales/preview', { method: 'POST', body: settled, signal }),
    enabled:
      !!customer &&
      !!shop &&
      !!selected.data &&
      discountReady &&
      Number(bookingAmount) > 0 &&
      planReady &&
      particulars.success,
    retry: false,
  });
  const action = useAction(async () => {
    if (!preview.data) return;
    const payload = {
      ...body,
      officer_id: officer ? Number(officer) : undefined,
      payment: {
        mode: method,
        instrument_details: instrument,
        ...(method !== 'cash' ? { reference } : {}),
        public_note: paymentNote,
      },
      backdate_reason: past ? backdateReason : undefined,
      public_notes: notes,
      preview_token: preview.data.preview_token,
    };
    const hash = JSON.stringify(payload);
    if (hash !== key.current.body) key.current = { body: hash, key: crypto.randomUUID() };
    return api<{ sale_id: number }>('/sales', {
      method: 'POST',
      body: payload,
      key: key.current.key,
    });
  }, 'Sale and booking payment recorded');
  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="New shop sale"
        description="Record the booking date, price and staged payment plan, then review the complete schedule."
      />
      <form
        className="split-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            !preview.data ||
            !preview.data.application_checklist?.complete ||
            !isCurrent ||
            !planReady ||
            !particulars.success ||
            preview.isFetching
          )
            return;
          try {
            const saved = await action.mutateAsync();
            if (saved) navigate(`/sales/${(saved as { sale_id: number }).sale_id}?created=1`);
          } catch {
            /* Preserve inputs. */
          }
        }}
      >
        <section className="panel space-y-5">
          <h2>Customer and property</h2>
          <details className="space-y-3">
            <summary>Application particulars</summary>
            <Field label="Application place" error={problemFor('place')}>
              <Input
                value={applicationPlace}
                onChange={(e) => setApplicationPlace(e.target.value)}
              />
            </Field>
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={nomineeOverride}
                onChange={(e) => setNomineeOverride(e.target.checked)}
              />
              Use a sale-specific nominee
            </label>
            {nomineeOverride &&
              (['name', 'cnic', 'relationship'] as const).map((field) => (
                <Field
                  key={field}
                  label={'Nominee ' + (field === 'cnic' ? 'CNIC' : field)}
                  hint={field === 'cnic' ? '13 digits, like 42101-1234567-1' : undefined}
                  error={nominee[field] ? problemFor(field) : undefined}
                >
                  <Input
                    value={nominee[field]}
                    onChange={(e) => setNominee({ ...nominee, [field]: e.target.value })}
                  />
                </Field>
              ))}
          </details>

          <SearchBox
            label="Search customers"
            value={term}
            onChange={setTerm}
            placeholder="Find customer by name, CNIC or phone…"
          />
          {customers.error && <ErrorState error={customers.error} />}
          <label className="field">
            <span>Customer</span>
            <NativeSelect
              aria-label="Customer"
              value={customer}
              required
              onChange={(e) => setCustomer(e.target.value)}
            >
              <option value="">Choose a customer…</option>
              {options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.customer_type}
                </option>
              ))}
            </NativeSelect>
          </label>
          <Link className="secondary-link" to="/customers">
            Manage customers
          </Link>
          <label className="field">
            <span>Shop floor</span>
            <NativeSelect
              aria-label="Shop floor"
              value={floor}
              onChange={(e) => {
                setFloor(e.target.value);
                setShop('');
                setChosenShop(undefined);
              }}
            >
              <option value="">All floors</option>
              {lookups.data?.floors.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <SearchBox
            label="Search shops"
            value={shopTerm}
            onChange={setShopTerm}
            placeholder="Find available shop…"
          />
          {shops.error && <ErrorState error={shops.error} />}
          <label className="field">
            <span>Available shop</span>
            <NativeSelect
              aria-label="Available shop"
              required
              value={shop}
              onChange={(e) => {
                setShop(e.target.value);
                setChosenShop(shopOptions.find((s) => s.id === Number(e.target.value)));
                setHistoricalRate(undefined);
              }}
            >
              <option value="">Choose a shop…</option>
              {shopOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shop_no} · {s.floor}
                </option>
              ))}
            </NativeSelect>
          </label>
          {user?.role !== 'officer' && (
            <details className="assignment-settings">
              <summary>Sales officer assignment</summary>
              <label className="field">
                <span>Sales officer</span>
                <NativeSelect
                  aria-label="Sales officer"
                  value={officer}
                  onChange={(e) => setOfficer(e.target.value)}
                >
                  <option value="">Assign to me</option>
                  {lookups.data?.officers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            </details>
          )}

          <h2>Dates and pricing</h2>
          <Field label="Booking date">
            <Input
              type="date"
              required
              max={businessDate()}
              value={bookingDate}
              onChange={(e) => setBookingDate(e.target.value)}
            />
          </Field>
          {past && (
            <>
              <Field
                label="Historical rate per square foot (PKR)"
                hint="Starts at today's inventory rate; editing this does not change inventory."
              >
                <Input
                  type="number"
                  required
                  min="0.01"
                  step="0.01"
                  value={historicalRate ?? currentShop?.rate_per_sqft ?? ''}
                  onChange={(e) => setHistoricalRate(e.target.value)}
                />
              </Field>
              <Field label="Reason for past booking date">
                <Textarea
                  required
                  minLength={3}
                  maxLength={1000}
                  value={backdateReason}
                  onChange={(e) => setBackdateReason(e.target.value)}
                />
              </Field>
            </>
          )}
          <DiscountFields
            percentage={tenant ? quote.data?.discount_pct || '' : discount}
            additional={additional}
            onPercentage={setDiscount}
            onAdditional={setAdditional}
            fixed={tenant}
            applied={quote.data?.discount_pct}
          />
          {quote.error && <ErrorState error={quote.error} retry={() => quote.refetch()} />}
          {!customer || !shop ? (
            <p className="muted">Choose a customer and shop to start.</p>
          ) : !shown ? (
            !quote.error && <Loading />
          ) : (
            <>
              {(!priceCurrent || quote.isFetching) && <Loading />}
              <div className="summary-strip !grid-cols-2">
                {[
                  ['Original property price', shown.list_price],
                  ['Booking amount', bookingAmount || '0'],
                  ['Discount on booking', shown.percentage_discount_amount ?? '0'],
                  ['Additional discount', additional],
                  ['Total discount', shown.discount_amount],
                  ['Customer pays now', received],
                  ['Corner premium', shown.corner_premium_amount ?? '0'],
                  [
                    'Road-facing ' + (shown.road_facing_direction || 'premium'),
                    shown.road_facing_amount ?? '0',
                  ],
                  ['Final property price', shown.net_price],
                ].map(([label, value]) => (
                  <div key={label} className="summary-item">
                    <span>{label}</span>
                    <Money value={value} />
                  </div>
                ))}
              </div>
              <h2>Booking and payment plan</h2>
              <label className="flex gap-3 items-start text-sm">
                <input
                  type="checkbox"
                  checked={special}
                  onChange={(e) => setSpecial(e.target.checked)}
                />
                <span>
                  Special sale
                  <small className="muted block">
                    Enter each payment by hand, or leave the balance without a schedule.
                  </small>
                </span>
              </label>
              {special ? (
                <>
                  <BookingFields
                    amount={bookingAmount}
                    listPrice={listPrice}
                    bookingEntry={bookingEntry}
                    setBookingEntry={setBookingEntry}
                  />
                  <ManualSchedule
                    value={payments}
                    onChange={setPayments}
                    balance={new Decimal(shown.net_price).minus(received).toFixed(2)}
                    minDate={bookingDate}
                  />
                </>
              ) : (
                <StagePlanEditor
                  value={{ ...plan, booking_amount: bookingAmount }}
                  onChange={setPlan}
                  net={shown.net_price}
                  received={received}
                  listPrice={listPrice}
                  bookingEntry={bookingEntry}
                  setBookingEntry={setBookingEntry}
                />
              )}
            </>
          )}
          <h2>Booking payment received</h2>
          <Field label="Payment method">
            <NativeSelect
              aria-label="Payment method"
              value={method}
              onChange={(e) => {
                setMethod(e.target.value);
                setReference('');
              }}
            >
              {['cash', 'bank', 'cheque', 'mom'].map((m) => (
                <option key={m} value={m}>
                  {m === 'mom'
                    ? 'MoM'
                    : m === 'bank'
                      ? 'Bank transfer'
                      : m[0].toUpperCase() + m.slice(1)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {method !== 'cash' && (
            <Field label={method === 'mom' ? 'MoM reference' : 'Payment / cheque reference'}>
              <Input
                required={['cheque', 'mom'].includes(method)}
                maxLength={100}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </Field>
          )}
          <p className="muted text-sm">
            {method === 'cash'
              ? 'Cash confirms immediately.'
              : 'The booking will remain unpaid until this payment is manually confirmed.'}
          </p>
          <details>
            <summary className="cursor-pointer text-sm">Customer-facing notes</summary>
            <div className="space-y-4 mt-4">
              <Field
                label="Sale notes"
                hint="Printed on the sale document. Internal follow-ups stay private."
              >
                <Textarea
                  value={notes}
                  maxLength={4000}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </Field>
              <Field label="Booking payment note">
                <Textarea
                  value={paymentNote}
                  maxLength={2000}
                  onChange={(e) => setPaymentNote(e.target.value)}
                />
              </Field>
            </div>
          </details>
          {action.error && <ErrorState error={action.error} />}

          <InstrumentFields mode={method} value={instrument} onChange={setInstrument} />
          <CompletenessChecklist
            checklist={preview.data?.application_checklist}
            customer={customer}
          />
          {!!customer && !!shop && (
            <Button
              type="button"
              variant="outline"
              disabled={preview.isFetching}
              onClick={() => {
                void selected.refetch();
                void quote.refetch();
                void preview.refetch();
              }}
            >
              Recheck application details
            </Button>
          )}
          <Button
            type="submit"
            disabled={
              !preview.data ||
              !preview.data.application_checklist?.complete ||
              !isCurrent ||
              !planReady ||
              !particulars.success ||
              preview.isFetching ||
              !!preview.error ||
              !!quote.error ||
              action.isPending ||
              (method !== 'cash' &&
                !(['bank', 'branch', 'instrument_date'] as const).every(
                  (k) => instrument[k] || instrument.not_applicable.includes(k),
                )) ||
              (past && backdateReason.trim().length < 3)
            }
          >
            {action.isPending ? 'Saving...' : 'Create sale and record booking'}
          </Button>
        </section>
        <div className="sale-review" tabIndex={0}>
          <SaleSummary
            customer={customer ? selected.data?.customer : undefined}
            shop={shop ? currentShop : undefined}
            officer={
              officer
                ? lookups.data?.officers.find((o) => o.id === Number(officer))?.name || ''
                : user?.name || ''
            }
            special={special}
            bookingDate={bookingDate}
            pastDate={past}
            historicalRate={past ? historicalRate : undefined}
            backdateReason={backdateReason}
            applicationPlace={applicationPlace}
            nominee={nomineeOverride ? nominee : undefined}
            quote={customer && shop && priceCurrent ? quote.data : undefined}
            additional={additional}
            bookingAmount={bookingAmount}
            method={method}
            reference={reference}
            instrument={instrument}
            notes={notes}
            paymentNote={paymentNote}
          />
          <section className="panel space-y-5" aria-label="Schedule review">
            <h2>Review payment schedule</h2>
            <p className="muted text-sm">
              {special
                ? 'The server checks your payments. Any balance you leave out has no due date and is never overdue.'
                : 'Dates and amounts below are calculated by the server. Work-start payments remain undated until an admin records work started.'}
            </p>
            {!customer || !shop ? (
              <p className="muted">Choose a customer and shop to review the schedule.</p>
            ) : priceCurrent && quote.error ? (
              <ErrorState error={quote.error} retry={() => quote.refetch()} />
            ) : !planReady ? (
              <p className="muted">Complete or remove the unfinished payment rows.</p>
            ) : !particulars.success ? (
              <div className="notice notice-text" role="status">
                <p>Finish “Application particulars” to see the schedule:</p>
                <ul className="list-disc pl-5">
                  {particularProblems.map((i) => (
                    <li key={i.path.join('.')}>{i.message}</li>
                  ))}
                </ul>
              </div>
            ) : !isCurrent || preview.isFetching ? (
              <Loading />
            ) : preview.error ? (
              <ErrorState error={preview.error} retry={() => preview.refetch()} />
            ) : preview.data ? (
              <>
                <div className="summary-strip !grid-cols-2">
                  <div className="summary-item">
                    <span>Final property price</span>
                    <Money value={preview.data.net_price} />
                  </div>
                  <div className="summary-item">
                    <span>Remaining after booking</span>
                    <Money value={preview.data.remaining_balance} />
                  </div>
                </div>
                <SchedulePreview rows={preview.data.schedule} />
              </>
            ) : (
              <p className="muted">
                {special
                  ? 'Enter a booking amount.'
                  : 'Enter a booking amount and the stage due dates.'}
              </p>
            )}
          </section>
        </div>
      </form>
    </>
  );
}
