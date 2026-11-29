import { ChartContainer, ChartTooltipContent } from '@/components/ui/chart';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import {
  AlertCircle,
  Clock3,
  CheckCheck,
  Wallet,
  RefreshCw,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import {
  PageHeader,
  ErrorState,
  Loading,
  SearchBox,
  Status,
  Money,
  useList,
} from '@/components/shared';
import { SalesTable } from '@/components/sales-table';
import { api, params } from '@/lib/api';
import { money, day } from '@/lib/utils';
import { useSession } from '@/lib/session';
import {
  canSell,
  type Dashboard,
  type Sale,
  type Page,
  type Lookups,
  type SaleDetail,
} from '@aero-group/contracts';
type Alerts = Record<
  string,
  {
    total: number;
    items: {
      sale_id: number;
      customer: string;
      shop_no: string;
      message: string;
      due_date: string;
      severity: string;
    }[];
  }
>;
export function Breakdown({
  title,
  description,
  rows,
  label,
  onClick,
}: {
  title: string;
  description: string;
  rows: Record<string, string | number>[];
  label: string;
  onClick: (r: Record<string, string | number>) => void;
}) {
  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <h2>{title}</h2>
          <p className="section-subtitle">{description}</p>
        </div>
      </div>
      {rows.length ? (
        <>
          <ChartContainer
            className="h-[220px] w-full"
            config={{
              overdue: { label: 'Overdue', color: '#c64b53' },
              pending: { label: 'Pending', color: '#c5aa02' },
              complete: { label: 'Complete', color: '#2a8c63' },
            }}
          >
            <BarChart
              data={rows}
              layout="vertical"
              margin={{ left: 0, right: 10 }}
              barSize={16}
              accessibilityLayer
            >
              <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 3" />
              <XAxis
                type="number"
                allowDecimals={false}
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey={label}
                width={86}
                tick={{ fill: 'var(--muted)', fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                content={<ChartTooltipContent />}
                cursor={{ fill: 'var(--secondary)' }}
                contentStyle={{
                  background: 'var(--card)',
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  fontSize: 13,
                  color: 'var(--foreground)',
                }}
              />
              {['overdue', 'pending', 'complete'].map((key, i) => (
                <Bar
                  key={key}
                  dataKey={key}
                  stackId="sales"
                  isAnimationActive={false}
                  fill={['#c64b53', '#c5aa02', '#2a8c63'][i]}
                  onClick={(_, index) => onClick(rows[index])}
                />
              ))}
            </BarChart>
          </ChartContainer>
          <div className="chart-legend">
            {['Overdue', 'Pending', 'Complete'].map((v, i) => (
              <span key={v}>
                <i style={{ background: ['#c64b53', '#c5aa02', '#2a8c63'][i] }} />
                {v}
              </span>
            ))}
          </div>
          <details className="mt-4 text-xs muted">
            <summary>View values and filter</summary>
            <div className="mt-2 flex flex-wrap gap-2">
              {rows.map((r, i) => (
                <button key={i} className="inline-stat" onClick={() => onClick(r)}>
                  {r[label]}: {r.overdue} overdue, {r.pending} pending, {r.complete} complete
                </button>
              ))}
            </div>
          </details>
        </>
      ) : (
        <div className="empty-state !py-10">
          <p>No sales in this selection.</p>
        </div>
      )}
    </section>
  );
}
export function SalePreview({ id, onClose }: { id: number | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['sale', id],
    queryFn: ({ signal }) => api<SaleDetail>(`/sales/${id}`, { signal }),
    enabled: !!id,
  });
  return (
    <Sheet open={!!id} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="sm:max-w-md overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Sale overview</SheetTitle>
          <SheetDescription>Review key figures, or open the complete sale record.</SheetDescription>
        </SheetHeader>
        <div className="p-6">
          {q.isPending ? (
            <Loading />
          ) : q.error ? (
            <ErrorState error={q.error} />
          ) : (
            q.data && (
              <>
                <div className="eyebrow">
                  {q.data.sale.floor} · Shop {q.data.sale.shop_no}
                </div>
                <h2 className="text-2xl mb-3">{q.data.sale.customer}</h2>
                <Status value={q.data.sale.status} />
                <div className="summary-strip !grid-cols-1">
                  {[
                    ['Principal balance', q.data.sale.balance],
                    ['Overdue principal', q.data.sale.overdue_amount],
                    ['Outstanding fees', q.data.sale.fee_due],
                  ].map(([label, value]) => (
                    <div className="summary-item" key={label}>
                      <span>{label}</span>
                      <Money value={value} />
                    </div>
                  ))}
                </div>
                <p className="muted text-sm mb-6">
                  Next due {day(q.data.sale.next_due)}
                  <br />
                  Officer: {q.data.sale.officer}
                </p>
                <Button asChild className="w-full">
                  <Link to={`/sales/${id}`} onClick={onClose}>
                    Open full sale
                  </Link>
                </Button>
                <Button asChild variant="outline" className="mt-3 w-full">
                  <Link to={`/customers/${q.data.sale.customer_id}`} onClick={onClose}>
                    View customer profile
                  </Link>
                </Button>
              </>
            )
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
export default function DashboardPage({ salesOnly = false }: { salesOnly?: boolean }) {
  const { user } = useSession();
  const list = useList(),
    [search, setSearch] = useSearchParams();
  const [preview, setPreview] = useState<number | null>(null);
  const floor = search.get('floor_id') || '',
    type = search.get('type_id') || '',
    status = search.get('status') || '';
  const set = (key: string, value: string) => list.change(key, value);
  const lookups = useQuery({ queryKey: ['lookups'], queryFn: () => api<Lookups>('/lookups') });
  const d = useQuery({
    queryKey: ['dashboard', floor, type],
    queryFn: ({ signal }) =>
      api<Dashboard>('/recovery/dashboard?' + params({ floor_id: floor, type_id: type }), {
        signal,
      }),
    refetchInterval: 60000,
    enabled: !salesOnly,
  });
  const sales = useQuery({
    queryKey: ['sales', search.toString()],
    queryFn: ({ signal }) => api<Page<Sale>>('/sales?' + search.toString(), { signal }),
    placeholderData: (previous) => previous,
    refetchInterval: 60000,
  });
  const alerts = useQuery({
    queryKey: ['alerts'],
    queryFn: () => api<Alerts>('/recovery/alerts'),
    refetchInterval: 60000,
    enabled: !salesOnly,
  });
  const refresh = () => {
    d.refetch();
    sales.refetch();
    alerts.refetch();
  };
  const titles = ['Overdue', 'Pending', 'Complete', 'Outstanding principal'];
  const kinds = ['overdue', 'pending', 'complete', 'total'] as const;
  const icons = [AlertCircle, Clock3, CheckCheck, Wallet];
  return (
    <>
      <PageHeader
        eyebrow="Property sales & recovery"
        title={salesOnly ? 'Sales' : 'Recovery dashboard'}
        description={
          salesOnly
            ? 'A complete view of permitted shop sales and their payment status.'
            : 'Keep every payment, customer, and commitment in view.'
        }
        actions={
          <>
            <Button variant="outline" onClick={refresh}>
              <RefreshCw size={16} className={d.isFetching ? 'animate-spin' : ''} />
              Refresh
            </Button>
            {user && canSell(user.role) && (
              <Button asChild>
                <Link to="/sales/new">
                  <Plus size={17} />
                  New sale
                </Link>
              </Button>
            )}
          </>
        }
      />
      {!salesOnly &&
        (d.isPending ? (
          <Loading />
        ) : d.error ? (
          <ErrorState error={d.error} retry={() => d.refetch()} />
        ) : (
          d.data && (
            <>
              <div className="metric-grid">
                {kinds.map((kind, i) => {
                  const Icon = icons[i],
                    metric = kind === 'total' ? null : d.data.by_status[kind];
                  return (
                    <button
                      key={kind}
                      className={`metric ${kind} ${status === kind ? 'selected' : ''}`}
                      onClick={() => kind !== 'total' && set('status', status === kind ? '' : kind)}
                      type="button"
                    >
                      <div className="metric-label">
                        {titles[i]}
                        <span className="metric-icon">
                          <Icon size={18} />
                        </span>
                      </div>
                      <div className="metric-value">
                        {kind === 'total'
                          ? money(d.data.totals.balance, false)
                          : metric?.count || 0}
                      </div>
                      <div className="metric-detail">
                        {kind === 'total'
                          ? 'PKR · Fees shown separately'
                          : `${money(metric?.amount || '0')} ${kind === 'complete' ? 'recovered' : kind === 'overdue' ? 'past due' : 'upcoming'}`}
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="chart-grid">
                <Breakdown
                  title="Recovery by floor"
                  description="Sale counts by recovery status. Select a bar to filter."
                  rows={d.data.by_floor}
                  label="floor"
                  onClick={(r) =>
                    set('floor_id', floor === String(r.floor_id) ? '' : String(r.floor_id))
                  }
                />
                <Breakdown
                  title="Customer mix"
                  description="Recovery status across your customer types."
                  rows={d.data.by_type}
                  label="type"
                  onClick={(r) =>
                    set('type_id', type === String(r.type_id) ? '' : String(r.type_id))
                  }
                />
              </div>
            </>
          )
        ))}
      <section className="mt-7">
        <div className="section-heading">
          <div>
            <h2>{salesOnly ? 'All sales' : 'Sales requiring your attention'}</h2>
            <p className="section-subtitle">
              One row per sale · Latest update{' '}
              {sales.dataUpdatedAt
                ? new Date(sales.dataUpdatedAt).toLocaleTimeString('en-PK', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'pending'}
            </p>
          </div>
          <SlidersHorizontal size={18} className="muted" />
        </div>
        <div className="filterbar">
          <SearchBox
            value={list.q}
            onChange={(v) => set('q', v)}
            placeholder="Search customer, shop or phone…"
          />
          <select
            className="filter-select"
            aria-label="Filter by floor"
            value={floor}
            onChange={(e) => set('floor_id', e.target.value)}
          >
            <option value="">All floors</option>
            {lookups.data?.floors.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <select
            className="filter-select"
            aria-label="Filter by customer type"
            value={type}
            onChange={(e) => set('type_id', e.target.value)}
          >
            <option value="">All customer types</option>
            {lookups.data?.types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <select
            className="filter-select"
            aria-label="Filter by status"
            value={status}
            onChange={(e) => set('status', e.target.value)}
          >
            <option value="">All statuses</option>
            {['overdue', 'pending', 'complete'].map((s) => (
              <option key={s} value={s}>
                {s[0].toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
          {search.size > 0 && (
            <Button variant="ghost" onClick={() => setSearch({})}>
              Clear
            </Button>
          )}
        </div>
        {sales.error ? (
          <ErrorState error={sales.error} retry={() => sales.refetch()} />
        ) : (
          <SalesTable
            data={sales.data}
            loading={sales.isFetching}
            onPage={(p) => set('page', String(p))}
            sort={search.get('sort') || ''}
            onSort={(s) => {
              setSearch((p) => {
                p.set('sort', s);
                p.set('direction', p.get('direction') === 'asc' ? 'desc' : 'asc');
                p.delete('page');
                return p;
              });
            }}
            onPreview={setPreview}
          />
        )}
      </section>
      {!salesOnly && alerts.data && (
        <div className="alert-grid">
          {['overdue', 'pending', 'complete'].map((kind) => (
            <section className="panel" key={kind}>
              <div className="section-heading !mb-2">
                <h2 className="capitalize">
                  {kind === 'pending'
                    ? 'Due soon'
                    : kind === 'complete'
                      ? 'Recently completed'
                      : 'Overdue alerts'}
                </h2>
                <Status value={kind} />
              </div>
              <p className="section-subtitle mb-2">
                {alerts.data[kind].total} alerts · All permitted sales
              </p>
              {alerts.data[kind].items.length ? (
                alerts.data[kind].items.slice(0, 3).map((a, i) => (
                  <button
                    key={`${a.sale_id}-${i}`}
                    className="alert-item"
                    onClick={() => setPreview(a.sale_id)}
                  >
                    {a.message}
                    <small>
                      Shop {a.shop_no} · {day(a.due_date)}
                    </small>
                  </button>
                ))
              ) : (
                <p className="muted text-sm py-6">Nothing requiring attention.</p>
              )}
            </section>
          ))}
        </div>
      )}
      <SalePreview id={preview} onClose={() => setPreview(null)} />
    </>
  );
}
