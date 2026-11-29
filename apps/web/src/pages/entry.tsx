import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Info } from 'lucide-react';
import { DynamicForm, type FormField } from '@/components/forms';
import {
  PageHeader,
  ErrorState,
  Loading,
  SearchBox,
  Money,
  DataTable,
  useAction,
} from '@/components/shared';
import { api, params } from '@/lib/api';
import { useSession } from '@/lib/session';
import { day } from '@/lib/utils';
import {
  businessDate,
  saleSchema,
  receiptSchema,
  type Lookups,
  type Customer,
  type Page,
  type Sale,
  type SaleDetail,
} from '@aero-group/contracts';
function useDebounced<T>(value: T, delay = 350) {
  const [v, set] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => set(value), delay);
    return () => clearTimeout(t);
  }, [JSON.stringify(value), delay]);
  return v;
}
type PlanPreview = {
  list_price: string;
  net_price: string;
  min_booking: string;
  booking_amount: string;
  needs_approval: boolean;
  max_discount_no_approval: number;
  schedule: { seq: number; kind: string; due_date: string; amount: string }[];
};
export function NewSale() {
  const { user } = useSession(),
    navigate = useNavigate(),
    [search] = useSearchParams();
  const [customerSearch, setCustomerSearch] = useState(''),
    [shopSearch, setShopSearch] = useState(''),
    [floor, setFloor] = useState('');
  const [values, setValues] = useState<Record<string, unknown>>({});
  const debounced = useDebounced(values);
  const lookups = useQuery({ queryKey: ['lookups'], queryFn: () => api<Lookups>('/lookups') });
  const customers = useQuery({
    queryKey: ['customer-search', customerSearch],
    queryFn: () =>
      api<Page<Customer>>('/customers?' + params({ q: customerSearch, pageSize: 100 })),
  });
  const preselected = useQuery({
    queryKey: ['customer', search.get('customer_id')],
    queryFn: () => api<{ customer: Customer }>(`/customers/${search.get('customer_id')}`),
    enabled: !!search.get('customer_id'),
  });
  const shops = useQuery({
    queryKey: ['available-shops', floor, shopSearch],
    queryFn: () =>
      api<Page<{ id: number; shop_no: string; floor: string; list_price: string }>>(
        '/shops?' + params({ status: 'available', floor_id: floor, q: shopSearch, pageSize: 100 }),
      ),
  });
  const preview = useQuery({
    queryKey: ['sale-preview', debounced],
    queryFn: ({ signal }) =>
      api<PlanPreview>('/sales/preview', { method: 'POST', body: debounced, signal }),
    enabled: !!debounced.shop_id && !!debounced.first_due,
    retry: false,
  });
  const action = useAction(
    (body: unknown) => api<{ sale_id: number }>('/sales', { method: 'POST', body }),
    'Sale created',
  );
  if (lookups.isPending) return <Loading />;
  if (lookups.error) return <ErrorState error={lookups.error} />;
  const cs = [...(customers.data?.items || [])];
  if (preselected.data && !cs.some((c) => c.id === preselected.data.customer.id))
    cs.unshift(preselected.data.customer);
  const fields: FormField[] = [
    {
      name: 'customer_id',
      label: 'Customer',
      type: 'select',
      numeric: true,
      optional: true,
      options: cs.map((c) => ({ value: c.id, label: `${c.name} · ${c.customer_type}` })),
      wide: true,
    },
    {
      name: 'shop_id',
      label: 'Available shop',
      type: 'select',
      numeric: true,
      optional: true,
      options: shops.data?.items.map((s) => ({ value: s.id, label: `${s.shop_no} · ${s.floor}` })),
      wide: true,
    },
    ...(user?.role !== 'officer'
      ? [
          {
            name: 'officer_id',
            label: 'Sales officer',
            type: 'select' as const,
            numeric: true,
            optional: true,
            options: lookups.data?.officers.map((o) => ({ value: o.id, label: o.name })),
          },
        ]
      : []),
    { name: 'discount_pct', label: 'Discount (%)', type: 'number', numeric: true },
    {
      name: 'booking_amount',
      label: 'Booking amount (PKR)',
      type: 'number',
      optional: true,
      hint: preview.data
        ? `Minimum ${preview.data.min_booking} PKR`
        : 'Minimum booking appears in the preview.',
    },
    { name: 'installments', label: 'Number of installments', type: 'number', numeric: true },
    { name: 'first_due', label: 'First installment due', type: 'date' },
    { name: 'freq_months', label: 'Months between installments', type: 'number', numeric: true },
    {
      name: 'possession_amount',
      label: 'Possession payment (optional)',
      type: 'number',
      optional: true,
    },
    { name: 'possession_date', label: 'Possession date', type: 'date', optional: true },
  ];
  const next = new Date(businessDate() + 'T12:00:00+05:00');
  next.setMonth(next.getMonth() + 1);
  return (
    <>
      <PageHeader
        eyebrow="Sales"
        title="New shop sale"
        description="Build a payment plan and review the exact schedule before saving."
      />
      <div className="split-form">
        <section className="panel">
          <h2 className="mb-5">Sale details</h2>
          <div className="space-y-4 mb-6">
            <SearchBox
              value={customerSearch}
              onChange={setCustomerSearch}
              placeholder="Find customer by name, CNIC or phone…"
            />
            <div className="flex gap-3 flex-wrap">
              <select
                aria-label="Shop floor"
                className="filter-select"
                value={floor}
                onChange={(e) => setFloor(e.target.value)}
              >
                <option value="">All floors</option>
                {lookups.data?.floors.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <SearchBox
                value={shopSearch}
                onChange={setShopSearch}
                placeholder="Find available shop…"
              />
            </div>
            <p className="muted text-xs">
              Search narrows the first 100 choices.{' '}
              <Link to="/customers" className="text-primary">
                Add a customer
              </Link>
            </p>
          </div>
          {customers.error || shops.error ? (
            <ErrorState error={customers.error || shops.error} />
          ) : (
            <DynamicForm
              schema={saleSchema.extend({
                booking_amount: z.union([z.string(), z.number()]).optional(),
              })}
              fields={fields}
              defaults={{
                customer_id: search.get('customer_id')
                  ? Number(search.get('customer_id'))
                  : undefined,
                discount_pct: 0,
                installments: 12,
                freq_months: 1,
                first_due: next.toISOString().slice(0, 10),
                possession_amount: '0',
              }}
              onValues={setValues}
              onSubmit={async (body) => {
                if (!shops.data?.items.some((shop) => shop.id === Number(body.shop_id)))
                  throw new Error('Choose a shop from the current available-shop selection.');
                const payload = {
                  ...body,
                  booking_amount: body.booking_amount || preview.data?.min_booking,
                };
                const created = (await action.mutateAsync(payload)) as { sale_id: number };
                navigate(`/sales/${created.sale_id}`);
              }}
              submit="Create sale"
            />
          )}
        </section>
        <section className="panel preview-panel">
          <div className="section-heading">
            <div>
              <h2>Payment schedule</h2>
              <p className="section-subtitle">Calculated by the same rules used when saving.</p>
            </div>
          </div>
          {!debounced.shop_id ? (
            <div className="empty-state">
              <Info className="muted" />
              <p>Choose a shop and first due date to preview the plan.</p>
            </div>
          ) : preview.isPending ? (
            <Loading />
          ) : preview.error ? (
            <ErrorState error={preview.error} />
          ) : (
            preview.data && (
              <>
                <div className="summary-strip !grid-cols-2 !mt-0">
                  {[
                    ['List price', preview.data.list_price],
                    ['Net price', preview.data.net_price],
                    ['Minimum booking', preview.data.min_booking],
                    ['Booking used', preview.data.booking_amount],
                  ].map(([label, value]) => (
                    <div className="summary-item" key={label}>
                      <span>{label}</span>
                      <Money value={value} />
                    </div>
                  ))}
                </div>
                {preview.data.needs_approval && (
                  <div className="notice mb-5">
                    Discount exceeds {preview.data.max_discount_no_approval}%. A manager must enter
                    this sale.
                  </div>
                )}
                <DataTable
                  data={{
                    items: preview.data.schedule,
                    total: preview.data.schedule.length,
                    page: 1,
                    pageSize: 242,
                  }}
                  columns={[
                    {
                      accessorKey: 'kind',
                      header: 'Payment',
                      cell: ({ row }) =>
                        row.original.seq === 0
                          ? 'Booking'
                          : row.original.kind === 'possession'
                            ? 'Possession'
                            : `Installment ${row.original.seq}`,
                    },
                    {
                      accessorKey: 'due_date',
                      header: 'Due',
                      cell: ({ row }) => day(row.original.due_date),
                    },
                    {
                      accessorKey: 'amount',
                      header: 'Amount',
                      cell: ({ row }) => <Money value={row.original.amount} />,
                    },
                  ]}
                />
              </>
            )
          )}
        </section>
      </div>
    </>
  );
}
export function ReceivePayment() {
  const [search] = useSearchParams();
  const [term, setTerm] = useState(''),
    [saleId, setSaleId] = useState(search.get('sale_id') || '');
  const [values, setValues] = useState<Record<string, unknown>>({});
  const debounced = useDebounced(values);
  const key = useRef({ hash: '', value: crypto.randomUUID() });
  const sales = useQuery({
    queryKey: ['payment-search', term],
    queryFn: () => api<Page<Sale>>('/sales?' + params({ q: term, pageSize: 100 })),
  });
  const sale = useQuery({
    queryKey: ['sale', Number(saleId)],
    queryFn: () => api<SaleDetail>(`/sales/${saleId}`),
    enabled: !!saleId,
  });
  const preview = useQuery({
    queryKey: ['allocation-preview', saleId, debounced.amount],
    queryFn: ({ signal }) =>
      api<{
        lines: { kind: string; label: string; due: string; applied: string }[];
        applied: string;
        advance: string;
      }>('/receipts/preview', {
        method: 'POST',
        body: { sale_id: Number(saleId), amount: debounced.amount },
        signal,
      }),
    enabled: !!saleId && Number(debounced.amount) > 0,
    retry: false,
  });
  const action = useAction((body: unknown) => {
    const hash = JSON.stringify(body);
    if (key.current.hash !== hash) key.current = { hash, value: crypto.randomUUID() };
    return api('/receipts', { method: 'POST', body, key: key.current.value });
  }, 'Payment recorded');
  const navigate = useNavigate();
  return (
    <>
      <PageHeader
        eyebrow="Payments"
        title="Receive payment"
        description="Preview allocation to late fees and principal before recording a receipt."
      />
      <div className="split-form">
        <section className="panel">
          <h2 className="mb-5">Find a sale</h2>
          <SearchBox
            value={term}
            onChange={setTerm}
            placeholder="Search customer, shop or phone…"
          />
          {sales.error ? (
            <ErrorState error={sales.error} />
          ) : (
            <label className="field mt-5">
              <span>Customer / shop</span>
              <select
                className="filter-select"
                value={saleId}
                onChange={(e) => setSaleId(e.target.value)}
              >
                <option value="">Choose an unpaid sale…</option>
                {(sale.data && !sales.data?.items.some((s) => s.sale_id === sale.data.sale.sale_id)
                  ? [sale.data.sale, ...(sales.data?.items || [])]
                  : sales.data?.items || []
                )
                  .filter((s) => s.status !== 'complete')
                  .map((s) => (
                    <option key={s.sale_id} value={s.sale_id}>
                      {s.customer} · {s.shop_no}
                    </option>
                  ))}
              </select>
              <small>Search to locate records outside the first 100 choices.</small>
            </label>
          )}
          {sale.error && <ErrorState error={sale.error} />}{' '}
          {sale.data && (
            <>
              <div className="summary-strip !grid-cols-2">
                <div className="summary-item">
                  <span>Principal balance</span>
                  <Money value={sale.data.sale.balance} />
                </div>
                <div className="summary-item">
                  <span>Outstanding fees</span>
                  <Money value={sale.data.sale.fee_due} />
                </div>
              </div>
              {sale.data.sale.status === 'complete' ? (
                <div className="notice">This sale is fully paid.</div>
              ) : (
                <DynamicForm
                  key={saleId}
                  schema={receiptSchema}
                  fields={[
                    { name: 'amount', label: 'Amount received (PKR)', type: 'number' },
                    {
                      name: 'mode',
                      label: 'Payment method',
                      type: 'select',
                      options: [
                        { value: 'cash', label: 'Cash' },
                        { value: 'bank', label: 'Bank transfer' },
                        { value: 'cheque', label: 'Cheque' },
                      ],
                    },
                    { name: 'received_on', label: 'Received date', type: 'date' },
                    {
                      name: 'cheque_no',
                      label: 'Cheque number',
                      optional: true,
                      hint: 'Required when recording a cheque.',
                    },
                  ]}
                  defaults={{ sale_id: Number(saleId), mode: 'cash', received_on: businessDate() }}
                  onValues={setValues}
                  onSubmit={async (body) => {
                    await action.mutateAsync(body);
                    navigate(`/sales/${saleId}?tab=receipts`);
                  }}
                  submit="Record payment"
                />
              )}
            </>
          )}
        </section>
        <section className="panel preview-panel">
          <h2 className="mb-5">Allocation preview</h2>
          {!saleId || !Number(debounced.amount) ? (
            <div className="notice">
              Choose a sale and enter an amount to see how it will be applied.
            </div>
          ) : preview.isPending ? (
            <Loading />
          ) : preview.error ? (
            <ErrorState error={preview.error} />
          ) : (
            preview.data && (
              <>
                {values.mode === 'cheque' && (
                  <div className="notice mb-5">
                    A cheque is recorded now and applied only after clearance.
                  </div>
                )}
                <DataTable
                  data={{
                    items: preview.data.lines,
                    total: preview.data.lines.length,
                    page: 1,
                    pageSize: 250,
                  }}
                  columns={[
                    { accessorKey: 'label', header: 'Applied to' },
                    {
                      accessorKey: 'due',
                      header: 'Due',
                      cell: ({ row }) => <Money value={row.original.due} />,
                    },
                    {
                      accessorKey: 'applied',
                      header: 'Applied now',
                      cell: ({ row }) => <Money value={row.original.applied} />,
                    },
                  ]}
                />
                <div className="mt-5 text-sm muted">
                  Applied <Money value={preview.data.applied} />
                  <br />
                  Unallocated advance <Money value={preview.data.advance} />
                </div>
              </>
            )
          )}
        </section>
      </div>
    </>
  );
}
