import { NativeSelect } from '@/components/ui/native-select';
import { FloorSalesSummary } from '@/components/floor-sales';
import './dashboard.css';
import { PrincipalPosition, RecoveryVisuals } from '@/components/recovery-visuals';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw, Plus, X, ArrowUpRight, Wallet, Clock3, ReceiptText } from 'lucide-react';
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
  Empty,
} from '@/components/shared';
import { SalesTable } from '@/components/sales-table';
import { api } from '@/lib/api';
import { money, day } from '@/lib/utils';
import { useSession } from '@/lib/session';
import {
  canSell,
  saleFilterSchema,
  type Dashboard,
  type RecoveryInsights,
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
const statusLabels = { overdue: 'Overdue', pending: 'Pending', complete: 'Principal paid' };
const scopeKeys = ['q', 'floor_id', 'type_id', 'status', 'officer_id', 'customer_id'] as const;

export function Breakdown({
  title,
  rows,
  label,
  selected,
  status,
  onClick,
}: {
  title: string;
  rows: Record<string, string | number>[];
  label: 'floor' | 'type';
  selected: string;
  status: string;
  onClick: (row: Record<string, string | number>, status?: string) => void;
}) {
  return (
    <section className="distribution-panel">
      <h3>{title}</h3>
      {!rows.length && <p className="visual-empty">No sales in this selection.</p>}
      <ul className="distribution-list">
        {rows.map((row) => {
          const total = Number(row.overdue) + Number(row.pending) + Number(row.complete);
          return (
            <li key={row[label + '_id']}>
              <button
                className="distribution-name"
                aria-pressed={selected === String(row[label + '_id'])}
                onClick={() => onClick(row)}
              >
                <span>{row[label]}</span>
                <small>
                  {total} {total === 1 ? 'sale' : 'sales'} <ArrowUpRight size={13} />
                </small>
              </button>
              <div className="distribution-track" aria-hidden="true">
                {(['overdue', 'pending', 'complete'] as const).map((kind) => (
                  <span
                    key={kind}
                    className={kind}
                    style={{ width: `${total ? (Number(row[kind]) / total) * 100 : 0}%` }}
                  />
                ))}
              </div>
              <div className="distribution-counts">
                {(['overdue', 'pending', 'complete'] as const).map((kind) => (
                  <button
                    key={kind}
                    aria-label={`Filter ${row[label]}: ${statusLabels[kind]}`}
                    aria-pressed={selected === String(row[label + '_id']) && status === kind}
                    onClick={() => onClick(row, kind)}
                  >
                    <i className={`status-dot ${kind}`} />
                    {row[kind]} {statusLabels[kind]}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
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
  const [search, setSearch] = useSearchParams();
  const [preview, setPreview] = useState<number | null>(null);
  useEffect(() => {
    const close = () => setPreview(null);
    window.addEventListener('aero:assistant-open', close);
    return () => window.removeEventListener('aero:assistant-open', close);
  }, []);
  const floor = search.get('floor_id') || '',
    type = search.get('type_id') || '',
    status = search.get('status') || '',
    term = search.get('q') || '';
  const scope = new URLSearchParams();
  for (const key of scopeKeys) if (search.has(key)) scope.set(key, search.get(key)!);
  const filterQuery = scope.toString();
  const validation = saleFilterSchema.safeParse(Object.fromEntries(scope));
  const valid = validation.success;
  const setFilters = (values: Record<string, string>) =>
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      next.delete('page');
      return next;
    });
  const set = (key: string, value: string) => setFilters({ [key]: value });
  const clearFilters = () =>
    setSearch((previous) => {
      const next = new URLSearchParams(previous);
      for (const key of scopeKeys) next.delete(key);
      next.delete('page');
      return next;
    });
  const lookups = useQuery({
    queryKey: ['lookups'],
    queryFn: ({ signal }) => api<Lookups>('/lookups', { signal }),
  });
  const d = useQuery({
    queryKey: ['dashboard', filterQuery],
    queryFn: ({ signal }) => api<Dashboard>('/recovery/dashboard?' + filterQuery, { signal }),
    refetchInterval: 60000,
    enabled: valid && !salesOnly,
  });
  const insights = useQuery({
    queryKey: ['recovery-insights', filterQuery],
    queryFn: ({ signal }) => api<RecoveryInsights>('/recovery/insights?' + filterQuery, { signal }),
    refetchInterval: 60000,
    enabled: valid && !salesOnly,
  });
  const alerts = useQuery({
    queryKey: ['alerts', filterQuery],
    queryFn: ({ signal }) => api<Alerts>('/recovery/alerts?' + filterQuery, { signal }),
    refetchInterval: 60000,
    enabled: valid && !salesOnly,
  });
  const sales = useQuery({
    queryKey: ['sales', filterQuery, search.toString()],
    queryFn: ({ signal }) => api<Page<Sale>>('/sales?' + search.toString(), { signal }),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === filterQuery ? previous : undefined,
    refetchInterval: 60000,
    enabled: valid,
  });
  const refreshing =
    sales.isFetching || (!salesOnly && (d.isFetching || insights.isFetching || alerts.isFetching));
  const refresh = () => {
    sales.refetch();
    if (!salesOnly) {
      d.refetch();
      insights.refetch();
      alerts.refetch();
    }
  };
  const chips = scopeKeys
    .filter((key) => scope.has(key))
    .map((key) => {
      const raw = scope.get(key)!;
      const labels: Record<string, string> = {
        q: `Search: ${raw}`,
        floor_id: `Floor: ${lookups.data?.floors.find((f) => String(f.id) === raw)?.name || raw}`,
        type_id: `Customer type: ${lookups.data?.types.find((t) => String(t.id) === raw)?.name || raw}`,
        status: `Status: ${statusLabels[raw as keyof typeof statusLabels] || raw}`,
        officer_id: `Officer: ${user?.role === 'officer' ? user.name : lookups.data?.officers.find((o) => String(o.id) === raw)?.name || raw}`,
        customer_id: `Customer #${raw}`,
      };
      return { key, label: labels[key] };
    });
  return (
    <>
      <PageHeader
        eyebrow="Property sales & recovery"
        title={salesOnly ? 'Sales' : 'Recovery dashboard'}
        description={
          salesOnly
            ? 'A complete view of permitted shop sales and their payment status.'
            : 'A clear view of payments received, payments due, and customers to follow up.'
        }
        actions={
          <>
            <Button variant="outline" onClick={refresh} disabled={!valid || refreshing}>
              <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
              {refreshing ? 'Refreshing...' : 'Refresh'}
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
      <section className="dashboard-filters" aria-label="Dashboard filters">
        <div className="dashboard-filter-fields">
          <div className="dashboard-search">
            <label htmlFor="dashboard-search">Search</label>
            <SearchBox
              id="dashboard-search"
              value={term}
              onChange={(value) => set('q', value)}
              placeholder="Search customer, shop or phone…"
            />
          </div>
          <div>
            <label htmlFor="dashboard-floor">Floor</label>
            <NativeSelect
              id="dashboard-floor"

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
            </NativeSelect>
          </div>
          <div>
            <label htmlFor="dashboard-type">Customer type</label>
            <NativeSelect
              id="dashboard-type"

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
            </NativeSelect>
          </div>
          <div>
            <label htmlFor="dashboard-status">Status</label>
            <NativeSelect
              id="dashboard-status"

              aria-label="Filter by status"
              value={status}
              onChange={(e) => set('status', e.target.value)}
            >
              <option value="">All statuses</option>
              {Object.entries(statusLabels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <div className="dashboard-filter-summary">
          <span role="status" aria-live="polite">
            <strong>
              {sales.isPlaceholderData
                ? 'Updating sales…'
                : sales.data
                  ? `${sales.data.total.toLocaleString()} matching ${sales.data.total === 1 ? 'sale' : 'sales'}`
                  : valid
                    ? 'Loading matching sales…'
                    : 'Invalid filter selection'}
            </strong>
            <small>Filters apply to everything below</small>
          </span>
          <div className="filter-chips">
            {chips.map((chip) => (
              <button
                key={chip.key}
                aria-label={`Remove ${chip.label}`}
                onClick={() => set(chip.key, '')}
              >
                {chip.label}
                <X size={13} />
              </button>
            ))}
          </div>
          {(chips.length > 0 || !valid) && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>
      </section>
      {lookups.error && <ErrorState error={lookups.error} retry={() => lookups.refetch()} />}
      {!valid ? (
        <ErrorState
          error={
            new Error(
              'A dashboard filter is invalid. Clear filters above and choose a valid selection.',
            )
          }
        />
      ) : (
        <>
          {!salesOnly &&
            (d.isPending ? (
              <Loading />
            ) : d.error && !d.data ? (
              <ErrorState error={d.error} retry={() => d.refetch()} />
            ) : (
              d.data && (
                <>
                  <div className="dashboard-context">
                    <span>Payments overview</span>
                    <span>
                      {new Date(d.dataUpdatedAt).toLocaleDateString('en-PK', {
                        timeZone: 'Asia/Karachi',
                        day: 'numeric',
                        month: 'long',
                        year: 'numeric',
                      })}{' '}
                      · {refreshing ? 'Updating…' : 'Updated'}
                    </span>
                  </div>
                  {d.error && <ErrorState error={d.error} retry={() => d.refetch()} />}
                  <section className="dashboard-summary" aria-label="Financial overview">
                    {[
                      {
                        label: 'Outstanding property payments',
                        amount: d.data.totals.balance,
                        note: 'Still to collect',
                        icon: Wallet,
                        tone: 'primary',
                      },
                      {
                        label: 'Property payments received',
                        amount: d.data.totals.received,
                        note: 'Allocated to the property price',
                        icon: ArrowUpRight,
                        tone: 'received',
                      },
                      {
                        label: 'Overdue property payments',
                        amount: d.data.totals.overdue_amount,
                        note: 'Unpaid after the due date',
                        icon: Clock3,
                        tone: 'overdue',
                      },
                      {
                        label: 'Due this month',
                        amount: d.data.totals.due_this_month ?? '0',
                        note:
                          'Earlier unpaid: ' +
                          money(d.data.totals.earlier_unpaid ?? 0) +
                          '; this month: ' +
                          money(d.data.totals.month_unpaid ?? 0),
                        icon: Clock3,
                        tone: 'primary',
                      },
                      {
                        label: 'Outstanding fees',
                        amount: d.data.totals.late_fees,
                        note: 'Shown separately from property payments',
                        icon: ReceiptText,
                        tone: 'fees',
                      },
                    ].map(({ label, amount, note, icon: Icon, tone }) => (
                      <article key={label} className={`payment-summary ${tone}`}>
                        <div>
                          <span>{label}</span>
                          <Icon size={18} />
                        </div>
                        <strong>{money(amount)}</strong>
                        <small>{note}</small>
                      </article>
                    ))}
                  </section>
                  <PrincipalPosition totals={d.data.totals} />
                  <div className="ledger-statuses" aria-label="Filter by sale status">
                    <span>{d.data.totals.sales} matching sales</span>
                    {(['overdue', 'pending', 'complete'] as const).map((kind) => (
                      <button
                        key={kind}
                        aria-pressed={status === kind}
                        className={status === kind ? 'selected' : ''}
                        onClick={() => set('status', status === kind ? '' : kind)}
                      >
                        <i className={`status-dot ${kind}`} />
                        <strong>{d.data!.by_status[kind]?.count || 0}</strong>
                        {statusLabels[kind]}
                      </button>
                    ))}
                  </div>
                  {insights.isPending && <Loading />}
                  {insights.error && (
                    <ErrorState error={insights.error} retry={() => insights.refetch()} />
                  )}
                  {insights.data && <RecoveryVisuals data={insights.data} />}
                  {alerts.error && (
                    <ErrorState error={alerts.error} retry={() => alerts.refetch()} />
                  )}
                  {alerts.data && (
                    <section className="attention-register" aria-label="Recovery alerts">
                      {(['overdue', 'pending', 'complete'] as const)
                        .filter((kind) => alerts.data[kind].total > 0)
                        .map((kind) => (
                          <section key={kind}>
                            <div className="section-heading !mb-2">
                              <h2>
                                {kind === 'pending'
                                  ? 'Due soon'
                                  : kind === 'complete'
                                    ? 'Recently completed'
                                    : 'Overdue alerts'}
                              </h2>
                              <Status value={kind} />
                            </div>
                            <p className="section-subtitle mb-2">
                              {alerts.data[kind].total} alerts · Matching sales
                            </p>
                            {alerts.data[kind].items.slice(0, 3).map((alert, index) => (
                              <button
                                key={`${alert.sale_id}-${index}`}
                                className="alert-item"
                                onClick={() => setPreview(alert.sale_id)}
                              >
                                {alert.message}
                                <small>
                                  Shop {alert.shop_no} · {day(alert.due_date)}
                                </small>
                              </button>
                            ))}
                          </section>
                        ))}
                    </section>
                  )}
                  <details className="sales-distribution">
                    <summary>Sales distribution by floor and customer type</summary>
                    <div className="distribution-grid">
                      <Breakdown
                        title="Recovery by floor"
                        rows={d.data.by_floor}
                        label="floor"
                        selected={floor}
                        status={status}
                        onClick={(row, kind) =>
                          setFilters(
                            kind
                              ? { floor_id: String(row.floor_id), status: kind }
                              : {
                                  floor_id:
                                    floor === String(row.floor_id) ? '' : String(row.floor_id),
                                },
                          )
                        }
                      />
                      <Breakdown
                        title="Customer mix"
                        rows={d.data.by_type}
                        label="type"
                        selected={type}
                        status={status}
                        onClick={(row, kind) =>
                          setFilters(
                            kind
                              ? { type_id: String(row.type_id), status: kind }
                              : {
                                  type_id: type === String(row.type_id) ? '' : String(row.type_id),
                                },
                          )
                        }
                      />
                    </div>
                  </details>
                </>
              )
            ))}
          <section className="sales-results">
            <div className="section-heading">
              <div>
                <h2>{salesOnly ? 'All sales' : 'Matching sales'}</h2>
                <p className="section-subtitle">
                  One row per sale · Latest update{' '}
                  {sales.dataUpdatedAt
                    ? new Date(sales.dataUpdatedAt).toLocaleTimeString('en-PK', {
                        timeZone: 'Asia/Karachi',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'pending'}
                </p>
              </div>
            </div>
            {sales.error && <ErrorState error={sales.error} retry={() => sales.refetch()} />}
            {sales.isPending ? (
              <Loading />
            ) : (
              (!sales.error || sales.data) && (
                <SalesTable
                  empty={
                    <Empty
                      title={chips.length ? 'No matching sales' : 'No sales yet'}
                      description={
                        chips.length
                          ? 'Try a different selection or clear the filters.'
                          : 'Sales will appear here once they are created.'
                      }
                      action={
                        chips.length ? (
                          <Button variant="outline" onClick={clearFilters}>
                            Reset selection
                          </Button>
                        ) : undefined
                      }
                    />
                  }
                  data={sales.data}
                  loading={sales.isFetching}
                  onPage={(page) =>
                    setSearch((previous) => {
                      const next = new URLSearchParams(previous);
                      next.set('page', String(page));
                      return next;
                    })
                  }
                  sort={search.get('sort') || ''}
                  sortDirection={search.get('direction') === 'asc' ? 'asc' : 'desc'}
                  onSort={(column) =>
                    setSearch((previous) => {
                      const next = new URLSearchParams(previous);
                      next.set('sort', column);
                      next.set(
                        'direction',
                        previous.get('sort') === column && previous.get('direction') === 'asc'
                          ? 'desc'
                          : 'asc',
                      );
                      next.delete('page');
                      return next;
                    })
                  }
                  onPreview={setPreview}
                />
              )
            )}
          </section>
        </>
      )}
      <SalePreview id={preview} onClose={() => setPreview(null)} />
      {!salesOnly && (
        <div className="floor-stock-section">
          <FloorSalesSummary />
        </div>
      )}
    </>
  );
}
