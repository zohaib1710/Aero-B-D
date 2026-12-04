import { DiscountFields } from './discount-fields';
import { RecurringFields, RevisionShares } from './staged-plan';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  isSpecialPlan,
  businessDate,
  type SpecialPayment,
  type SaleDetail,
  type RevisionPreview,
  type SaleVersion,
  type Page,
  type Lookups,
} from '@aero-group/contracts';
import { Button } from './ui/button';
import { ActionDialog, ErrorState, Loading, Money, useAction } from './shared';
import { SchedulePreview } from './payment-plan';
import { ManualSchedule, paymentsComplete } from './manual-schedule';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useSettled } from '@/lib/use-settled';
import { PdfActions } from './pdf-actions';
import { day, percent } from '@/lib/utils';

export function ProfileSaleRevision({
  sale,
  customer,
  onClose,
}: {
  sale: number;
  customer: number;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: ['sale', String(sale)],
    queryFn: ({ signal }) => api<SaleDetail>(`/sales/${sale}`, { signal }),
  });
  if (q.isPending || q.error)
    return (
      <ActionDialog
        open
        onOpenChange={(v) => !v && onClose()}
        title="Change discount / payment plan"
      >
        {q.error ? <ErrorState error={q.error} retry={() => q.refetch()} /> : <Loading />}
      </ActionDialog>
    );
  if (q.data.sale.customer_id !== customer)
    return (
      <ActionDialog
        open
        onOpenChange={(v) => !v && onClose()}
        title="Change discount / payment plan"
      >
        <p>This sale does not belong to this customer.</p>
      </ActionDialog>
    );
  return <SaleRevision detail={q.data} onClose={onClose} />;
}

export function SaleRevision({ detail: d, onClose }: { detail: SaleDetail; onClose: () => void }) {
  const client = useQueryClient(),
    s = d.sale,
    { user } = useSession();
  const [additional, setAdditional] = useState(s.additional_discount_amount || '0');
  const [discount, setDiscount] = useState(s.discount_pct),
    [reason, setReason] = useState(''),
    [replace, setReplace] = useState(false),
    [overdue, setOverdue] = useState(false);
  const [plan, setPlan] = useState({
    period_months: 30,
    due_day: 10,
    recurring: { monthly: 36, quarterly: 25, semiannual: 0 },
  });
  const special = isSpecialPlan(s.staged_plan),
    tomorrow = new Date(Date.parse(businessDate()) + 86400000).toISOString().slice(0, 10);
  const [payments, setPayments] = useState<SpecialPayment[]>(() =>
    d.schedule
      .filter((r) => !r.retired && !!r.due_date && r.due_date >= tomorrow && Number(r.unpaid) > 0)
      .map((r) => ({ due_date: r.due_date!, amount: r.unpaid })),
  );
  const manual = special && replace,
    rowsReady = !manual || paymentsComplete(payments);
  const key = useRef({ body: '', key: crypto.randomUUID() });
  const lookup = useQuery({ queryKey: ['lookups'], queryFn: () => api<Lookups>('/lookups') });
  const tenant = !!lookup.data?.types.find((t) => t.id === s.type_id)?.tenant_discounted;
  const discountReady = discount.trim() !== '';
  const body = {
    discount_pct: Number(discount),
    additional_discount_amount: additional,
    reason,
    include_overdue: replace && overdue,
    plan: manual
      ? { mode: 'manual' as const, payments }
      : replace
        ? { mode: 'replace' as const, ...plan }
        : { mode: 'keep' as const },
    expected_version: s.revision,
  };
  const settled = useSettled(body),
    current = JSON.stringify(body) === JSON.stringify(settled);
  const preview = useQuery<RevisionPreview>({
    queryKey: ['revision-preview', s.sale_id, settled],
    placeholderData: (previous) => previous,
    queryFn: ({ signal }) =>
      api<RevisionPreview>(`/sales/${s.sale_id}/revisions/preview`, {
        method: 'POST',
        body: settled,
        signal,
      }),
    enabled: !!lookup.data && discountReady && rowsReady && reason.trim().length >= 3,
    retry: false,
  });
  const action = useAction(async (payload: unknown) => {
    const hash = JSON.stringify(payload);
    if (key.current.body !== hash) key.current = { body: hash, key: crypto.randomUUID() };
    return api(`/sales/${s.sale_id}/revisions`, {
      method: 'POST',
      body: payload,
      key: key.current.key,
    });
  }, 'Discount and payment plan updated');
  return (
    <ActionDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Change discount / payment plan"
      description={`Shop ${s.shop_no}. Paid principal and accrued fees are preserved. Every change creates a historical version.`}
    >
      <DiscountFields
        percentage={discount}
        additional={additional}
        onPercentage={setDiscount}
        onAdditional={setAdditional}
        fixed={tenant || !lookup.data}
        applied={preview.data?.discount_pct}
        basis={s.discount_basis || 'price'}
      />
      {lookup.error && <ErrorState error={lookup.error} retry={() => lookup.refetch()} />}
      <label className="field">
        <span>Future payment dates</span>
        <NativeSelect
          value={replace ? 'replace' : 'keep'}
          onChange={(e) => {
            setReplace(e.target.value === 'replace');
            setOverdue(false);
          }}
        >
          <option value="keep">Keep existing dates</option>
          <option value="replace">
            {special ? 'Edit payments by hand' : 'Choose a new remaining period'}
          </option>
        </NativeSelect>
      </label>
      {replace ? (
        <>
          {special ? (
            <>
              <ManualSchedule value={payments} onChange={setPayments} minDate={tomorrow} />
              <p className="muted text-sm">
                These replace all unpaid future payments. Anything left over has no due date.
              </p>
            </>
          ) : (
            <>
              <RecurringFields value={plan} onChange={setPlan} />
              <RevisionShares
                value={plan}
                net={preview.data?.net_price}
                remaining={preview.data?.remaining}
                onChange={(recurring) => setPlan({ ...plan, recurring })}
              />
              <p className="muted text-sm">Replacement installments start one month from today.</p>
            </>
          )}
          {['admin', 'manager'].includes(user?.role || '') && (
            <label className="flex gap-3 items-start text-sm">
              <input
                type="checkbox"
                checked={overdue}
                onChange={(e) => setOverdue(e.target.checked)}
              />
              Move due and overdue principal into the new future schedule.
            </label>
          )}
        </>
      ) : (
        <p className="notice notice-text">
          Only unpaid future amounts are redistributed. Existing dates and due/overdue obligations
          stay unchanged.
        </p>
      )}
      <label className="field">
        <span>Reason for revision</span>
        <Textarea
          value={reason}
          maxLength={1000}
          onChange={(e) => setReason(e.target.value)}
          required
        />
      </label>
      {!discountReady ? (
        <p className="field-error">Enter a discount, or 0 for no discount.</p>
      ) : reason.trim().length < 3 ? (
        <p className="muted text-sm">Enter a reason to preview the change.</p>
      ) : !rowsReady ? (
        <p className="muted text-sm">Complete the payment rows to preview the change.</p>
      ) : !current || preview.isFetching ? (
        <Loading />
      ) : preview.error ? (
        <ErrorState error={preview.error} />
      ) : (
        preview.data && (
          <>
            <h3>Before and after</h3>
            <div className="revision-comparison">
              <div>
                <small>Current net price</small>
                <Money value={s.net_price} />
              </div>
              <div>
                <small>Revised net price</small>
                <Money value={preview.data.net_price} />
              </div>
              <div>
                <small>Percentage discount amount</small>
                <Money value={preview.data.percentage_discount_amount || '0'} />
              </div>
              <div>
                <small>Additional discount</small>
                <Money value={preview.data.additional_discount_amount || '0'} />
              </div>
              <div>
                <small>Saved corner premium</small>
                <Money value={preview.data.corner_premium_amount || '0'} />
              </div>
              <div>
                <small>Principal received</small>
                <Money value={preview.data.principal_received} />
              </div>
              <div>
                <small>Protected due principal</small>
                <Money value={preview.data.protected_due} />
              </div>
              <div>
                <small>Remaining to schedule</small>
                <Money value={preview.data.remaining} />
              </div>
              <div>
                <small>Accrued fees retained</small>
                <Money value={s.fee_due} />
              </div>
            </div>
            <details>
              <summary>Current schedule</summary>
              <SchedulePreview rows={d.schedule} />
            </details>
            <h3>Revised future schedule</h3>
            <SchedulePreview rows={preview.data.schedule} />
          </>
        )
      )}
      {action.error && (
        <ErrorState
          error={action.error}
          retry={() => {
            action.reset();
            client.invalidateQueries({ queryKey: ['sale'] });
            preview.refetch();
          }}
        />
      )}
      <Button
        disabled={
          !current ||
          !rowsReady ||
          !discountReady ||
          preview.isFetching ||
          !!preview.error ||
          !preview.data?.preview_token ||
          action.isPending ||
          !lookup.data ||
          !!lookup.error
        }
        onClick={async () => {
          try {
            await action.mutateAsync({ ...body, preview_token: preview.data?.preview_token });
            onClose();
          } catch {
            /* Keep the draft for correction. */
          }
        }}
      >
        Confirm discount and schedule revision
      </Button>
    </ActionDialog>
  );
}
export function SaleVersions({ sale }: { sale: number }) {
  const [page, setPage] = useState(1),
    q = useQuery({
      queryKey: ['sale-versions', sale, page],
      queryFn: ({ signal }) =>
        api<Page<SaleVersion>>(`/sales/${sale}/versions?page=${page}`, { signal }),
    });
  return q.isPending ? (
    <Loading />
  ) : q.error ? (
    <ErrorState error={q.error} />
  ) : (
    <div className="space-y-4">
      {q.data.items.map((v) => (
        <details className="panel" key={v.version}>
          <summary className="cursor-pointer">
            Version {v.version} · {day(v.created_at)} · {v.reason}
          </summary>
          <div className="mt-4 space-y-3">
            <p className="muted text-xs">
              {v.source === 'legacy' ? 'Baseline recorded' : 'Recorded'} by{' '}
              {v.actor || 'unknown historical actor'} ·{' '}
              {new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Karachi',
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(new Date(v.created_at))}{' '}
              (Asia/Karachi)
            </p>
            <p className="muted text-sm">
              Original property price <Money value={v.price.list_price} /> · Discount{' '}
              {percent(v.price.discount_pct)} · Net <Money value={v.price.net_price} />
            </p>
            <p className="muted text-sm">
              Additional discount <Money value={v.price.additional_discount_amount || '0'} />;
              corner premium <Money value={v.price.corner_premium_amount || '0'} />; road-facing{' '}
              {v.price.road_facing_direction || 'premium'}{' '}
              <Money value={v.price.road_facing_amount || '0'} />.
            </p>
            <PdfActions kind="schedule" filters={{ sale_id: sale, version: v.version }} />
            <SchedulePreview rows={v.schedule} />
          </div>
        </details>
      ))}
      <div className="flex gap-3">
        <Button variant="outline" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
          Previous versions
        </Button>
        <Button
          variant="outline"
          disabled={page * q.data.pageSize >= q.data.total}
          onClick={() => setPage((p) => p + 1)}
        >
          More versions
        </Button>
      </div>
    </div>
  );
}
