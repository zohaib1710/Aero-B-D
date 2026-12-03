import { NativeSelect } from '@/components/ui/native-select';
import type { ColumnDef } from '@tanstack/react-table';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  paymentLabel,
  undatedLabel,
  type Schedule,
  type Page,
  type ScheduleTotals,
  type CustomerSchedule,
  type CurrentScheduleRow,
} from '@aero-group/contracts';
import { DataTable, Money, Status, Loading, ErrorState, Empty, saleLink } from './shared';
import { Button } from './ui/button';
import { PdfActions } from './pdf-actions';
import { api, params } from '@/lib/api';
import { day } from '@/lib/utils';

export function ScheduleSummary({ totals }: { totals: ScheduleTotals }) {
  return (
    <div className="summary-strip !mt-4 !mb-5">
      {(
        [
          ['Principal scheduled', totals.scheduled],
          ['Confirmed principal paid', totals.paid],
          ['Principal remaining', totals.remaining],
          ['Outstanding fees', totals.fees],
        ] as const
      ).map(([label, value]) => (
        <div className="summary-item" key={label}>
          <span>{label}</span>
          <Money value={value} />
        </div>
      ))}
    </div>
  );
}
export function PaymentScheduleTable({
  data,
  combined = false,
  loading,
  onPage,
  actions,
}: {
  data?: Page<Schedule>;
  combined?: boolean;
  loading?: boolean;
  onPage?: (page: number) => void;
  actions?: (row: Schedule) => React.ReactNode;
}) {
  const columns: ColumnDef<Schedule, unknown>[] = [
    ...(combined
      ? [
          {
            id: 'sale',
            header: 'Shop / sale',
            cell: ({ row }: { row: { original: Schedule } }) => {
              const r = row.original as CurrentScheduleRow;
              return (
                <div className="min-w-36">
                  {saleLink(r.sale_id, r.shop_no)}
                  <div className="record-secondary">
                    {r.floor} · Version {r.revision}
                  </div>
                </div>
              );
            },
          },
        ]
      : []),
    {
      id: 'payment',
      header: 'Payment',
      cell: ({ row }) => (
        <span className="whitespace-normal min-w-36 inline-block">
          {paymentLabel(row.original)}
        </span>
      ),
    },
    {
      accessorKey: 'due_date',
      header: 'Due date',
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {row.original.due_date ? day(row.original.due_date) : undatedLabel(row.original.kind)}
        </span>
      ),
    },
    ...(['amount', 'paid_amount', 'unpaid', 'fee_due'] as const).map((key, index) => ({
      accessorKey: key,
      header: [
        'Scheduled principal',
        'Confirmed principal paid',
        'Principal remaining',
        'Outstanding fees',
      ][index],
      cell: ({ row }: { row: { original: Schedule } }) => <Money value={row.original[key]} />,
      meta: { align: 'right' },
    })),
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <Status value={row.original.status} days={row.original.days_late} />,
    },
  ];
  if (actions)
    columns.push({ id: 'actions', header: 'Actions', cell: ({ row }) => actions(row.original) });
  return (
    <DataTable
      data={data}
      columns={columns}
      loading={loading}
      onPage={onPage}
      empty={
        <Empty
          title="No accessible payment schedules"
          description="No active or completed sale schedules match this selection. Cancelled sales are excluded."
        />
      }
    />
  );
}
export function CustomerSchedules({ customer }: { customer: number }) {
  const [search, setSearch] = useSearchParams();
  const sale = search.get('sale_id') || '',
    page = search.get('page') || '1',
    pageSize = search.get('pageSize') || '25';
  const q = useQuery({
    queryKey: ['customer-schedule', customer, sale, page, pageSize],
    queryFn: ({ signal }) =>
      api<CustomerSchedule>(
        `/customers/${customer}/schedule?` + params({ sale_id: sale || undefined, page, pageSize }),
        { signal },
      ),
  });
  const change = (key: string, value: string) =>
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      if (key !== 'page') next.delete('page');
      return next;
    });
  if (q.isPending) return <Loading />;
  if (q.error)
    return (
      <div className="space-y-3">
        <ErrorState error={q.error} retry={() => q.refetch()} />
        <Button variant="outline" onClick={() => setSearch({ tab: 'schedule' })}>
          Reset schedule selection
        </Button>
      </div>
    );
  return (
    <section aria-label="Customer payment schedules" className="space-y-4">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <label className="field min-w-0 w-full sm:w-72">
          <span>Shop / sale schedule</span>
          <NativeSelect value={sale} onChange={(e) => change('sale_id', e.target.value)}>
            <option value="">All permitted shops</option>
            {q.data.sales.map((s) => (
              <option key={s.sale_id} value={s.sale_id}>
                Shop {s.shop_no} · Sale #{s.sale_id}
              </option>
            ))}
          </NativeSelect>
        </label>
        <PdfActions
          kind="customer-schedule"
          filters={{ customer_id: customer, sale_id: sale || undefined }}
        />
      </div>
      <p className="muted text-sm">
        Current payment position as of {day(q.data.as_of)}. Totals cover all matching rows.
        Confirmed principal only; fees and advances are separate. Cancelled sales are excluded.
      </p>
      <ScheduleSummary totals={q.data.totals} />
      <PaymentScheduleTable
        data={q.data}
        combined
        loading={q.isFetching}
        onPage={(p) => change('page', String(p))}
      />
    </section>
  );
}
