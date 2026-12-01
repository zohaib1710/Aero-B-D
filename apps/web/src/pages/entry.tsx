import { InstrumentFields } from '@/components/application-particulars';
import type { InstrumentDetails } from '@aero-group/contracts';
import { NativeSelect } from '@/components/ui/native-select';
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
import { SchedulePreview } from '@/components/payment-plan';
import { Button } from '@/components/ui/button';
import type { ScheduleLine } from '@aero-group/contracts';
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
export { default as NewSale } from './flexible-sale';
export function ReceivePayment() {
  const [search] = useSearchParams();
  const [term, setTerm] = useState(''),
    [saleId, setSaleId] = useState(search.get('sale_id') || '');
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [instrument, setInstrument] = useState<InstrumentDetails>({
    not_applicable: [],
    on_account_of: 'Installment payment',
  });
  useEffect(() => {
    setInstrument((current) =>
      ['Installment payment', 'Extra payment'].includes(current.on_account_of || '')
        ? {
            ...current,
            on_account_of: values.purpose === 'extra' ? 'Extra payment' : 'Installment payment',
          }
        : current,
    );
  }, [values.purpose]);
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
    queryKey: [
      'allocation-preview',
      saleId,
      debounced.amount,
      debounced.purpose,
      debounced.received_on,
      debounced.backdate_reason,
      debounced.public_note,
    ],
    queryFn: ({ signal }) =>
      api<{
        lines: { kind: string; label: string; due: string; applied: string }[];
        applied: string;
        advance: string;
        expected_version: number;
        preview_token: string;
        schedule: ScheduleLine[];
      }>('/receipts/preview', {
        method: 'POST',
        body: {
          sale_id: Number(saleId),
          amount: debounced.amount,
          purpose: debounced.purpose || 'ordinary',
          received_on: debounced.received_on,
          backdate_reason: debounced.backdate_reason,
          public_note: debounced.public_note,
        },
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
          <InstrumentFields
            mode={String(values.mode || 'cash')}
            value={instrument}
            onChange={setInstrument}
          />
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
              <NativeSelect value={saleId} onChange={(e) => setSaleId(e.target.value)}>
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
              </NativeSelect>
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
                    {
                      name: 'purpose',
                      label: 'Payment purpose',
                      type: 'select',
                      options: [
                        { value: 'ordinary', label: 'Ordinary installment payment' },
                        { value: 'extra', label: 'Extra payment — reduce future amounts' },
                      ],
                    },
                    { name: 'amount', label: 'Amount received (PKR)', type: 'number' },
                    {
                      name: 'mode',
                      label: 'Payment method',
                      type: 'select',
                      options: [
                        { value: 'cash', label: 'Cash' },
                        { value: 'bank', label: 'Bank transfer' },
                        { value: 'cheque', label: 'Cheque' },
                        { value: 'mom', label: 'MoM' },
                      ],
                    },
                    { name: 'received_on', label: 'Received date', type: 'date' },
                    ...(String(values.received_on || businessDate()) < businessDate()
                      ? [
                          {
                            name: 'backdate_reason',
                            label: 'Reason for past received date',
                            type: 'textarea' as const,
                            wide: true,
                          },
                        ]
                      : []),
                    {
                      name: 'public_note',
                      label: 'Customer-facing payment note',
                      type: 'textarea',
                      optional: true,
                      wide: true,
                    },
                    ...(values.mode && values.mode !== 'cash'
                      ? [
                          {
                            name: 'cheque_no',
                            label:
                              values.mode === 'mom'
                                ? 'MoM reference'
                                : 'Cheque / payment reference',
                            optional: true,
                            hint: 'Required for cheque and MoM payments.',
                          },
                        ]
                      : []),
                  ]}
                  defaults={{
                    sale_id: Number(saleId),
                    mode: 'cash',
                    purpose: 'ordinary',
                    received_on: businessDate(),
                  }}
                  onValues={setValues}
                  submitDisabled={
                    (!!values.mode &&
                      values.mode !== 'cash' &&
                      !(['bank', 'branch', 'instrument_date'] as const).every(
                        (k) => instrument[k] || instrument.not_applicable.includes(k),
                      )) ||
                    JSON.stringify(values) !== JSON.stringify(debounced) ||
                    preview.isFetching ||
                    !!preview.error ||
                    !preview.data?.preview_token
                  }
                  onSubmit={async (body) => {
                    await action.mutateAsync({
                      ...body,
                      cheque_no: body.mode === 'cash' ? undefined : body.cheque_no,
                      instrument_details: instrument,
                      expected_version: preview.data?.expected_version,
                      preview_token: preview.data?.preview_token,
                    });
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
          {saleId && Number(debounced.amount) > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={preview.isFetching}
              onClick={() => {
                preview.refetch();
                sale.refetch();
              }}
            >
              Refresh allocation preview
            </Button>
          )}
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
                {values.mode !== 'cash' && (
                  <div className="notice mb-5">
                    This payment is recorded as pending and applied only after manual confirmation.
                  </div>
                )}
                {values.purpose === 'extra' && (
                  <div className="space-y-3 mb-5">
                    <p className="notice">
                      Future amounts after confirmation; payment dates stay unchanged.
                    </p>
                    <SchedulePreview rows={preview.data.schedule} />
                  </div>
                )}
                {values.purpose !== 'extra' && (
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
                        meta: { align: 'right' },
                      },
                      {
                        accessorKey: 'applied',
                        header: 'Applied now',
                        cell: ({ row }) => <Money value={row.original.applied} />,
                        meta: { align: 'right' },
                      },
                    ]}
                  />
                )}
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
