import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { useRef, useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  type Customer,
  type Page,
  type Lookups,
  type SimplePlan,
  type FlexiblePreview,
} from '@aero-group/contracts';
import { Button } from '@/components/ui/button';
import { PageHeader, SearchBox, Loading, ErrorState, Money, useAction } from '@/components/shared';
import { SimplePlanFields, SchedulePreview } from '@/components/payment-plan';
import { api, params } from '@/lib/api';
import { useSession } from '@/lib/session';

import { useSettled } from '@/lib/use-settled';
export default function FlexibleSale() {
  const [chosenShop, setChosenShop] = useState<{ id: number; shop_no: string; floor: string }>();
  const [search] = useSearchParams(),
    navigate = useNavigate(),
    { user } = useSession();
  const [customer, setCustomer] = useState(search.get('customer_id') || ''),
    [shop, setShop] = useState(''),
    [officer, setOfficer] = useState(''),
    [term, setTerm] = useState(''),
    [shopTerm, setShopTerm] = useState(''),
    [floor, setFloor] = useState('');
  const [discount, setDiscount] = useState('10');
  const [plan, setPlan] = useState<SimplePlan>({
    booking_amount: '',
    period_months: 12,
    larger_installments: 'none',
  });
  const [method, setMethod] = useState('cash'),
    [reference, setReference] = useState('');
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
      api<Page<{ id: number; shop_no: string; floor: string }>>(
        '/shops?' + params({ floor_id: floor, q: shopTerm, status: 'available', pageSize: 100 }),
        { signal },
      ),
  });
  const tenant = !!lookups.data?.types.find((t) => t.id === selected.data?.customer.type_id)
    ?.tenant_discounted;
  const discountReady = tenant || discount.trim() !== '';
  const priceBody = {
    customer_id: Number(customer),
    shop_id: Number(shop),
    ...(!tenant ? { discount_pct: Number(discount) } : {}),
  };
  const priceInput = useSettled(priceBody);
  const priceCurrent = JSON.stringify(priceBody) === JSON.stringify(priceInput);
  const quote = useQuery({
    queryKey: ['sale-pricing', priceInput],
    queryFn: ({ signal }) =>
      api<FlexiblePreview>('/sales/pricing', { method: 'POST', body: priceInput, signal }),
    enabled: !!customer && !!shop && !!selected.data && discountReady,
    retry: false,
  });
  const body = { ...priceBody, plan },
    settled = useSettled(body),
    isCurrent = JSON.stringify(body) === JSON.stringify(settled);
  const preview = useQuery({
    queryKey: ['sale-preview', settled],
    queryFn: ({ signal }) =>
      api<FlexiblePreview>('/sales/preview', { method: 'POST', body: settled, signal }),
    enabled:
      !!customer && !!shop && !!selected.data && discountReady && Number(plan.booking_amount) > 0,
    retry: false,
  });
  const action = useAction(async (payload: unknown) => {
    const hash = JSON.stringify(payload);
    if (hash !== key.current.body) key.current = { body: hash, key: crypto.randomUUID() };
    return api<{ sale_id: number }>('/sales', {
      method: 'POST',
      body: payload,
      key: key.current.key,
    });
  }, 'Sale and booking payment recorded');
  const options = [...(customers.data?.items || [])];
  const shopOptions = [...(shops.data?.items || [])];
  if (
    chosenShop &&
    Number(shop) === chosenShop.id &&
    !shopOptions.some((s) => s.id === chosenShop.id)
  )
    shopOptions.unshift(chosenShop);
  if (selected.data && !options.some((c) => c.id === selected.data.customer.id))
    options.unshift(selected.data.customer);
  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="New shop sale"
        description="Choose the booking amount and monthly plan, then review the schedule."
      />
      <form
        className="split-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!preview.data || !isCurrent || preview.isFetching) return;
          try {
            const result = await action.mutateAsync({
              ...body,
              officer_id: officer ? Number(officer) : undefined,
              payment: { mode: method, ...(method !== 'cash' ? { reference } : {}) },
              preview_token: preview.data.preview_token,
            });
            navigate(`/sales/${(result as { sale_id: number }).sale_id}`);
          } catch {
            /* The mutation exposes the recoverable error below without losing form values. */
          }
        }}
      >
        <section className="panel space-y-5">
          <h2>Customer and property</h2>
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
          <h2>Booking and payment plan</h2>
          <label className="field">
            <span>Booking amount (PKR)</span>
            <Input
              aria-label="Booking amount (PKR)"
              aria-describedby="booking-help"
              type="number"
              min="0.01"
              step="0.01"
              required
              value={plan.booking_amount}
              onChange={(e) => setPlan({ ...plan, booking_amount: e.target.value })}
            />
            <small id="booking-help">
              This is also the initial payment recorded with the sale.
            </small>
          </label>
          <label className="field">
            <span>Discount (%)</span>
            <Input
              type="number"
              min="0"
              max="99.99"
              step="0.01"
              aria-label="Discount (%)"
              required
              readOnly={tenant}
              value={tenant ? quote.data?.discount_pct || '' : discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
            {tenant && <small>The tenant floor discount is fixed and preapproved.</small>}
          </label>
          {!discountReady ? (
            <p className="field-error">Enter a discount, or 0 for no discount.</p>
          ) : !priceCurrent || quote.isFetching ? (
            <Loading />
          ) : quote.error ? (
            <ErrorState error={quote.error} />
          ) : (
            quote.data && (
              <div className="summary-strip !grid-cols-2">
                {[
                  ['Current rate per sq ft', quote.data.rate_per_sqft],
                  ['Original property price', quote.data.list_price],
                  ['Discount amount', quote.data.discount_amount],
                  ['Net price', quote.data.net_price],
                ].map(([label, value]) => (
                  <div className="summary-item" key={label}>
                    <span>{label}</span>
                    <Money value={value} />
                  </div>
                ))}
              </div>
            )
          )}
          <SimplePlanFields
            value={plan}
            onChange={(values) => setPlan({ ...plan, ...values })}
            disabled={!!quote.data && Number(plan.booking_amount) === Number(quote.data.net_price)}
          />
          <label className="field">
            <span>Payment method</span>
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
          </label>
          {method !== 'cash' && (
            <label className="field">
              <span>{method === 'mom' ? 'MoM reference' : 'Payment / cheque reference'}</span>
              <Input
                value={reference}
                required={['cheque', 'mom'].includes(method)}
                maxLength={100}
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
          )}
          {method !== 'cash' && (
            <p className="notice notice-text">
              The booking will remain unpaid until admin, manager, or accounts staff confirms this
              payment.
            </p>
          )}
          {action.error && (
            <ErrorState
              error={action.error}
              retry={() => {
                action.reset();
                preview.refetch();
                shops.refetch();
              }}
            />
          )}
          <Button
            disabled={
              !preview.data ||
              !discountReady ||
              !!preview.error ||
              !isCurrent ||
              preview.isFetching ||
              action.isPending ||
              !!quote.error ||
              !priceCurrent ||
              quote.isFetching
            }
            type="submit"
          >
            {action.isPending ? 'Saving…' : 'Create sale and record booking'}
          </Button>
        </section>
        <section className="panel preview-panel space-y-5">
          <h2>Review payment schedule</h2>
          <p className="muted text-sm">Review all dates and amounts before creating the sale.</p>
          {!customer || !shop ? (
            <p className="notice notice-text">Choose a customer and shop to start.</p>
          ) : !discountReady ? (
            <p className="notice notice-text">Enter a discount to review the price and schedule.</p>
          ) : !Number(plan.booking_amount) ? (
            <p className="notice notice-text">
              Enter a booking amount to see the monthly payment schedule.
            </p>
          ) : !isCurrent || preview.isPending ? (
            <Loading />
          ) : quote.error ? (
            <p className="notice notice-text">
              Resolve the pricing issue in the sale details before continuing.
            </p>
          ) : preview.error ? (
            <ErrorState error={preview.error} />
          ) : (
            preview.data && (
              <>
                <div className="summary-strip !mt-0 !grid-cols-2">
                  <div className="summary-item">
                    <span>Net property price</span>
                    <Money value={preview.data.net_price} />
                  </div>
                  <div className="summary-item">
                    <span>Discount</span>
                    {preview.data.discount_pct}%
                  </div>
                  <div className="summary-item">
                    <span>Booking payment</span>
                    <Money value={plan.booking_amount} />
                  </div>
                  <div className="summary-item">
                    <span>Remaining balance</span>
                    <Money value={preview.data.remaining_balance!} />
                  </div>
                  {preview.data.schedule.length > 1 && (
                    <>
                      <div className="summary-item">
                        <span>Ordinary installment</span>
                        <Money value={preview.data.ordinary_installment!} />
                      </div>
                      {Number(preview.data.larger_installment) > 0 && (
                        <div className="summary-item">
                          <span>Larger installment</span>
                          <Money value={preview.data.larger_installment!} />
                        </div>
                      )}
                    </>
                  )}
                </div>
                <p className="muted text-sm">
                  Booking is dated today. Monthly payments start one month later. Larger
                  installments are double the ordinary amount; the final payment includes any
                  rounding adjustment.
                </p>
                <SchedulePreview rows={preview.data.schedule} />
              </>
            )
          )}
        </section>
      </form>
    </>
  );
}
