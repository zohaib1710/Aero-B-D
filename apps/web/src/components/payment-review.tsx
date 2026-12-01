import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from './ui/button';
import { ActionDialog, Loading, ErrorState, Money, useAction } from './shared';
import { SchedulePreview } from './payment-plan';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useSettled } from '@/lib/use-settled';
import type { ScheduleLine } from '@aero-group/contracts';
import { PdfActions } from './pdf-actions';

export function PaymentActions({ receipt: r }: { receipt: Record<string, unknown> }) {
  const { user } = useSession();
  const [operation, setOperation] = useState<string | null>(null),
    [reason, setReason] = useState(''),
    [date, setDate] = useState(''),
    [restore, setRestore] = useState('');
  const key = useRef({ body: '', key: crypto.randomUUID() });
  const decision = {
      action: operation,
      reason: reason || undefined,
      ...(date && restore ? { dates: [{ due_date: date, amount: restore }] } : {}),
    },
    settled = useSettled(decision),
    current = JSON.stringify(decision) === JSON.stringify(settled);
  const preview = useQuery({
    queryKey: ['payment-decision', r.id, settled],
    queryFn: ({ signal }) =>
      api<{
        schedule: ScheduleLine[];
        expected_version: number;
        preview_token: string;
        requires_dates?: boolean;
        restoration_amount?: string;
        status: { received?: string; balance?: string; fee_due?: string };
      }>(`/receipts/${r.id}/decision-preview`, { method: 'POST', body: settled, signal }),
    enabled:
      !!operation &&
      operation !== 'reject' &&
      (operation === 'confirm' || reason.trim().length >= 3),
    retry: false,
  });
  const action = useAction(async (body: unknown) => {
    const hash = JSON.stringify(body);
    if (key.current.body !== hash) key.current = { body: hash, key: crypto.randomUUID() };
    return api(`/receipts/${r.id}/${operation}`, { method: 'POST', body, key: key.current.key });
  }, 'Payment updated');
  const cashier = !!user && ['admin', 'manager', 'accounts'].includes(user.role),
    manager = !!user && ['admin', 'manager'].includes(user.role),
    pending = r.confirmation_status === 'pending';
  const open = (op: string) => {
    setReason('');
    setDate('');
    setRestore('');
    setOperation(op);
  };
  return (
    <div className="row-actions payment-actions">
      <PdfActions kind="receipt" filters={{ receipt_id: r.id }} compact />
      {!r.is_reversed && cashier && pending && (
        <>
          <Button variant="outline" size="sm" onClick={() => open('confirm')}>
            Confirm
          </Button>
          <Button variant="ghost" size="sm" onClick={() => open('reject')}>
            Reject
          </Button>
        </>
      )}
      {!r.is_reversed && r.confirmation_status === 'confirmed' && manager && (
        <Button variant="ghost" size="sm" onClick={() => open('reverse')}>
          Reverse
        </Button>
      )}
      {!r.is_reversed &&
        cashier &&
        ['cheque', 'mom'].includes(String(r.mode)) &&
        r.confirmation_status !== 'rejected' && (
          <Button variant="ghost" size="sm" onClick={() => open('bounce')}>
            Bounce
          </Button>
        )}
      {operation && (
        <ActionDialog
          open
          onOpenChange={(v) => !v && setOperation(null)}
          title={`${operation[0].toUpperCase() + operation.slice(1)} payment #${r.id}`}
          description="Review the financial result before saving. Each action is recorded in the sale history."
        >
          <p>
            Payment amount: <Money value={r.amount} />
          </p>
          {operation !== 'confirm' && (
            <label className="field">
              <span>Reason</span>
              <Textarea
                value={reason}
                maxLength={1000}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          {operation !== 'reject' &&
            (preview.isFetching || !current ? (
              <Loading />
            ) : preview.error ? (
              <ErrorState error={preview.error} />
            ) : preview.data?.requires_dates ? (
              <div className="notice notice-text">
                Choose a new future payment date for{' '}
                <Money value={preview.data.restoration_amount} /> of restored principal.
              </div>
            ) : (
              preview.data && (
                <>
                  <div className="summary-strip !grid-cols-2">
                    <div className="summary-item">
                      <span>Principal balance after</span>
                      <Money value={preview.data.status.balance} />
                    </div>
                    <div className="summary-item">
                      <span>Fees after</span>
                      <Money value={preview.data.status.fee_due} />
                    </div>
                  </div>
                  <SchedulePreview rows={preview.data.schedule} />
                </>
              )
            ))}
          {operation !== 'confirm' && operation !== 'reject' && (
            <details open={!!preview.data?.requires_dates}>
              <summary className="cursor-pointer text-sm">
                Provide replacement date if no future payments remain
              </summary>
              <div className="grid gap-3 mt-3 sm:grid-cols-2">
                <label className="field">
                  <span>New future due date</span>
                  <Input
                    type="date"
                    value={date}
                    onChange={(e) => {
                      setDate(e.target.value);
                      if (!restore)
                        setRestore(preview.data?.restoration_amount || String(r.amount));
                    }}
                  />
                </label>
                <label className="field">
                  <span>Principal to restore (PKR)</span>
                  <Input
                    type="number"
                    step="0.01"
                    value={restore}
                    onChange={(e) => setRestore(e.target.value)}
                  />
                </label>
              </div>
            </details>
          )}
          {action.error && (
            <ErrorState
              error={action.error}
              retry={() => {
                action.reset();
                preview.refetch();
              }}
            />
          )}
          <Button
            disabled={
              action.isPending ||
              (operation === 'reject'
                ? reason.trim().length < 3
                : !current || preview.isFetching || !!preview.error || !preview.data?.preview_token)
            }
            onClick={async () => {
              try {
                await action.mutateAsync(
                  operation === 'reject' ? { reason } : { ...decision, ...preview.data },
                );
                setOperation(null);
              } catch {
                /* Keep the review open so the operator can refresh or correct it. */
              }
            }}
          >
            Save {operation}
          </Button>
        </ActionDialog>
      )}
    </div>
  );
}
