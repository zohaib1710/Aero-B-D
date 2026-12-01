import { CompletenessChecklist } from './application-particulars';
import type { ApplicationChecklist } from '@aero-group/contracts';
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Sale, Page, SaleDocumentMetadata } from '@aero-group/contracts';
import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { Button } from './ui/button';
import { Textarea } from './ui/textarea';
import { Input } from './ui/input';
import { Field, ErrorState, ActionDialog, DataTable, useAction } from './shared';
import { PdfActions } from './pdf-actions';

export function SaleDocuments({ sale }: { sale: Sale }) {
  const { user } = useSession(),
    [page, setPage] = useState(1),
    [edit, setEdit] = useState(false),
    [notes, setNotes] = useState(sale.public_notes || ''),
    [reason, setReason] = useState('');
  const [appEdit, setAppEdit] = useState(false),
    [place, setPlace] = useState(sale.application?.place || ''),
    [nomineeOverride, setNomineeOverride] = useState(!!sale.application?.nominee_override),
    [nominee, setNominee] = useState(
      sale.application?.nominee_override || { name: '', cnic: '', relationship: '' },
    );
  const canEdit = !!user && ['admin', 'manager', 'officer'].includes(user.role);
  const key = useRef({ body: '', key: crypto.randomUUID() });
  const q = useQuery({
    queryKey: ['sale-documents', sale.sale_id, page],
    queryFn: ({ signal }) =>
      api<Page<SaleDocumentMetadata>>(`/sales/${sale.sale_id}/documents?page=${page}`, { signal }),
  });
  const readiness = useQuery({
    queryKey: ['packet-readiness', sale.sale_id, sale.revision],
    queryFn: ({ signal }) =>
      api<ApplicationChecklist & { snapshot_token: string; expected_version: number }>(
        `/sales/${sale.sale_id}/documents/readiness`,
        { signal },
      ),
  });
  const booking = useQuery({
    queryKey: ['booking-receipt', sale.sale_id],
    queryFn: () =>
      api<Page<{ id: number; purpose: string }>>(`/sales/${sale.sale_id}/receipts?pageSize=100`),
  });
  const terms = useQuery({
    queryKey: ['published-terms'],
    queryFn: () => api<{ published: { id: number } | null }>('/terms'),
  });
  const save = useAction(async () => {
    const body = { public_notes: notes, reason, expected_version: sale.revision };
    const hash = JSON.stringify(body);
    if (key.current.body !== hash) key.current = { body: hash, key: crypto.randomUUID() };
    return api(`/sales/${sale.sale_id}/notes`, { method: 'POST', body, key: key.current.key });
  }, 'Sale notes saved');
  const saveApplication = useAction(async () => {
    const body = {
      expected_version: sale.revision,
      reason,
      application: { place, ...(nomineeOverride ? { nominee_override: nominee } : {}) },
    };
    const hash = 'application:' + JSON.stringify(body);
    if (key.current.body !== hash) key.current = { body: hash, key: crypto.randomUUID() };
    return api(`/sales/${sale.sale_id}/application`, {
      method: 'POST',
      body,
      key: key.current.key,
    });
  }, 'Application details saved');
  const issue = useAction(async () => {
    const fresh = await readiness.refetch();
    if (!fresh.data?.complete)
      throw new Error('Complete the application particulars before issuing');
    const body = {
      expected_version: fresh.data.expected_version,
      snapshot_token: fresh.data.snapshot_token,
    };
    const hash = 'issue:' + JSON.stringify(body);
    if (key.current.body !== hash) key.current = { body: hash, key: crypto.randomUUID() };
    return api(`/sales/${sale.sale_id}/documents`, { method: 'POST', body, key: key.current.key });
  }, 'Sale document issued');
  return (
    <section className="panel space-y-5">
      <h2>Application packets and booking receipt</h2>
      {booking.data?.items
        .filter((r) => r.purpose === 'booking')
        .map((r) => (
          <div key={r.id} className="flex gap-3 flex-wrap items-center">
            <span>Booking receipt #{r.id}</span>
            <PdfActions kind="receipt" filters={{ receipt_id: r.id }} />
          </div>
        ))}
      <CompletenessChecklist checklist={readiness.data} customer={sale.customer_id} />
      {readiness.error && <ErrorState error={readiness.error} retry={() => readiness.refetch()} />}
      <p className="muted text-sm">
        Issued versions preserve their company details, terms, notes, pricing and payment position.
        A later note or terms edit does not rewrite an issued document.
      </p>
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-sm">Unissued draft preview:</span>
        <PdfActions kind="sale-agreement" filters={{ sale_id: sale.sale_id }} />
      </div>
      <div className="notice notice-text">
        {terms.data?.published
          ? `Published terms version #${terms.data.published.id} will be used for the next final document.`
          : 'Terms have not been published. Draft previews remain available; an admin must review and publish the terms before a final document can be issued.'}
      </div>
      <div>
        <h3>Customer-facing sale notes</h3>
        <p className="whitespace-pre-wrap text-sm mt-2">
          {sale.public_notes || 'No customer-facing notes.'}
        </p>
      </div>
      {canEdit && (
        <div className="flex gap-3 flex-wrap">
          <Button
            variant="outline"
            onClick={() => {
              setNotes(sale.public_notes || '');
              setReason('');
              setEdit(true);
            }}
          >
            Edit sale notes
          </Button>
          <Button
            disabled={
              !terms.data?.published ||
              !readiness.data?.complete ||
              readiness.isFetching ||
              issue.isPending
            }
            onClick={() => {
              void issue.mutateAsync().catch(() => {});
            }}
          >
            {issue.isPending ? 'Issuing...' : 'Issue application packet'}
          </Button>
        </div>
      )}
      {issue.error && <ErrorState error={issue.error} />}
      {q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : (
        <DataTable
          data={q.data}
          loading={q.isFetching}
          onPage={setPage}
          columns={[
            { accessorKey: 'version', header: 'Document version' },
            { accessorKey: 'sale_revision', header: 'Schedule version' },
            { accessorKey: 'terms_id', header: 'Terms version' },
            { accessorKey: 'created_at', header: 'Issued' },
            {
              id: 'pdf',
              header: 'Document',
              cell: ({ row }) => (
                <PdfActions
                  kind="sale-agreement"
                  filters={{ sale_id: sale.sale_id, document_id: row.original.id }}
                />
              ),
            },
          ]}
        />
      )}
      {canEdit && (
        <Button
          variant="outline"
          onClick={() => {
            setReason('');
            setAppEdit(true);
          }}
        >
          Edit application particulars
        </Button>
      )}
      {appEdit && (
        <ActionDialog open onOpenChange={setAppEdit} title="Sale application particulars">
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await saveApplication.mutateAsync();
                setAppEdit(false);
              } catch {
                /* Keep entered details. */
              }
            }}
          >
            <Field label="Application place">
              <Input
                required
                maxLength={160}
                value={place}
                onChange={(e) => setPlace(e.target.value)}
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
              Object.entries(nominee).map(([field, value]) => (
                <Field key={field} label={'Nominee ' + field}>
                  <Input
                    required
                    value={value}
                    onChange={(e) => setNominee({ ...nominee, [field]: e.target.value })}
                  />
                </Field>
              ))}
            <Field label="Reason">
              <Input
                required
                minLength={3}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            {saveApplication.error && <ErrorState error={saveApplication.error} />}
            <Button disabled={saveApplication.isPending}>Save application details</Button>
          </form>
        </ActionDialog>
      )}
      {edit && (
        <ActionDialog open onOpenChange={setEdit} title="Edit customer-facing sale notes">
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await save.mutateAsync();
                setEdit(false);
              } catch {
                /* Keep values. */
              }
            }}
          >
            <Field label="Sale notes">
              <Textarea
                rows={6}
                maxLength={4000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
            <Field label="Reason">
              <Input
                required
                minLength={3}
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            {save.error && <ErrorState error={save.error} />}
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving...' : 'Save sale notes'}
            </Button>
          </form>
        </ActionDialog>
      )}
    </section>
  );
}
