import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { type FloorSales } from '@aero-group/contracts';
import { ErrorState, Loading } from './shared';
import { PdfActions } from './pdf-actions';
export function FloorSalesSummary() {
  const q = useQuery({
    queryKey: ['floor-stock'],
    refetchInterval: 60000,
    queryFn: ({ signal }) => api<FloorSales[]>('/inventory/floors', { signal }),
  });
  return (
    <section className="panel space-y-5">
      <div className="flex justify-between gap-3 flex-wrap">
        <div>
          <h2>Shops sold by floor</h2>
          <p className="section-subtitle">
            Whole-floor stock · Booked and fully paid shops count as sold. Independent of recovery
            filters.
          </p>
        </div>
        <PdfActions kind="inventory" />
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.map((f) => (
            <div key={f.floor_id} className="rounded-lg border p-4 space-y-3">
              <div className="flex justify-between">
                <h3>{f.floor}</h3>
                <strong className="text-primary tabular-nums">
                  {f.total ? `${f.percentage_sold}%` : '—'}
                </strong>
              </div>
              {!f.total ? (
                <p className="muted text-sm">No shops configured</p>
              ) : (
                <>
                  <p className="text-sm">
                    {f.sold} of {f.total} shops sold
                  </p>
                  <div
                    className="h-2 rounded-full bg-secondary overflow-hidden"
                    role="progressbar"
                    aria-label={`${f.floor} sold`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Number(f.percentage_sold)}
                  >
                    <div
                      className="h-full bg-primary rounded-full"
                      style={{ width: `${f.percentage_sold}%` }}
                    />
                  </div>
                  <p className="muted text-xs">
                    Booked {f.booked} · Fully paid {f.fully_paid} · Available {f.available}
                  </p>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
