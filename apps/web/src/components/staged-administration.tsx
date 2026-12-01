import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  businessDate,
  type Lookups,
  type Page,
  type ConstructionImpact,
} from '@aero-group/contracts';
import { api, params } from '@/lib/api';
import { useSettled } from '@/lib/use-settled';
import { Field, ErrorState, Loading, DataTable, SearchBox, useAction } from './shared';
import { Input } from './ui/input';
import { NativeSelect } from './ui/native-select';
import { Textarea } from './ui/textarea';
import { Button } from './ui/button';

export function Construction() {
  const [scope, setScope] = useState('floor'),
    [floor, setFloor] = useState(''),
    [shop, setShop] = useState(''),
    [term, setTerm] = useState(''),
    [date, setDate] = useState(businessDate()),
    [reason, setReason] = useState(''),
    [correction, setCorrection] = useState(false),
    [page, setPage] = useState(1);
  const keys = useRef({ body: '', key: crypto.randomUUID() });
  const lookup = useQuery({ queryKey: ['lookups'], queryFn: () => api<Lookups>('/lookups') });
  const shops = useQuery({
    queryKey: ['construction-shops', floor, term],
    queryFn: ({ signal }) =>
      api<Page<{ id: number; shop_no: string; floor: string }>>(
        '/shops?' + params({ floor_id: floor, q: term, pageSize: 100 }),
        { signal },
      ),
    enabled: scope === 'shop',
  });
  const input = {
    ...(scope === 'floor' ? { floor_id: Number(floor) } : { shop_id: Number(shop) }),
    effective_date: date,
    reason,
    correction,
  };
  const settled = useSettled(input),
    current = JSON.stringify(input) === JSON.stringify(settled);
  const preview = useQuery({
    queryKey: ['construction-preview', settled],
    queryFn: ({ signal }) =>
      api<ConstructionImpact>('/construction/preview', { method: 'POST', body: settled, signal }),
    enabled: !!(scope === 'floor' ? floor : shop) && reason.trim().length >= 3 && !!date,
    retry: false,
  });
  const history = useQuery({
    queryKey: ['construction-events', page],
    queryFn: () => api<Page<Record<string, unknown>>>(`/construction/events?page=${page}`),
  });
  const save = useAction(async () => {
    const body = { ...input, preview_token: preview.data?.preview_token };
    const hash = JSON.stringify(body);
    if (keys.current.body !== hash) keys.current = { body: hash, key: crypto.randomUUID() };
    return api('/construction/events', { method: 'POST', body, key: keys.current.key });
  }, 'Construction event recorded');
  return (
    <div className="space-y-6">
      <section className="panel space-y-4">
        <h2>Record work started</h2>
        <p className="muted text-sm">
          The work-start stage becomes due on the actual start date, or booking date if later.
          Existing shop starts are not triggered twice. Past dates may create overdue payments under
          existing fee rules.
        </p>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!current || !preview.data || preview.isFetching) return;
            try {
              await save.mutateAsync();
              setReason('');
            } catch {
              /* Keep values. */
            }
          }}
        >
          <div className="form-grid">
            <Field label="Apply to">
              <NativeSelect value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="floor">Whole floor</option>
                <option value="shop">Individual shop</option>
              </NativeSelect>
            </Field>
            <Field label={scope === 'floor' ? 'Floor' : 'Filter shops by floor'}>
              <NativeSelect
                required={scope === 'floor'}
                value={floor}
                onChange={(e) => {
                  setFloor(e.target.value);
                  setShop('');
                }}
              >
                <option value="">{scope === 'floor' ? 'Choose a floor' : 'All floors'}</option>
                {lookup.data?.floors.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          {scope === 'shop' && (
            <>
              <SearchBox
                label="Find shop"
                value={term}
                onChange={(v) => {
                  setTerm(v);
                  setShop('');
                }}
              />
              <Field label="Shop">
                <NativeSelect value={shop} required onChange={(e) => setShop(e.target.value)}>
                  <option value="">Choose a shop</option>
                  {shops.data?.items.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.shop_no} · {s.floor}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <p className="muted text-xs">Search to locate shops outside the first 100 choices.</p>
            </>
          )}
          <Field label="Actual work-start date">
            <Input
              required
              type="date"
              max={businessDate()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field label="Reason">
            <Textarea
              required
              minLength={3}
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <label className="flex gap-2 items-center text-sm">
            <input
              type="checkbox"
              checked={correction}
              onChange={(e) => setCorrection(e.target.checked)}
            />
            Correct a previously recorded date
          </label>
          {preview.isFetching ? (
            <Loading />
          ) : preview.error ? (
            <ErrorState error={preview.error} />
          ) : current && preview.data ? (
            <>
              <h3>Payment impact</h3>
              <DataTable
                data={{
                  items: preview.data.affected,
                  total: preview.data.affected.length,
                  page: 1,
                  pageSize: 1000,
                }}
                columns={[
                  { accessorKey: 'shop_no', header: 'Shop' },
                  { accessorKey: 'sale_id', header: 'Sale' },
                  { accessorKey: 'due_date', header: 'Work-stage due date' },
                  { accessorKey: 'previous_version', header: 'Current version' },
                ]}
              />
              <p className="muted text-sm">
                {preview.data.affected.length} sale(s) affected. A zero-sale event still records
                construction status for future bookings.
              </p>
            </>
          ) : null}
          {save.error && <ErrorState error={save.error} />}
          <Button
            type="submit"
            disabled={
              !current || !preview.data || preview.isFetching || !!preview.error || save.isPending
            }
          >
            {save.isPending ? 'Saving...' : 'Confirm work-start event'}
          </Button>
        </form>
      </section>
      <section className="panel space-y-4">
        <h2>Construction history</h2>
        {history.error ? (
          <ErrorState error={history.error} />
        ) : (
          <DataTable
            data={history.data}
            loading={history.isFetching}
            onPage={setPage}
            columns={['effective_date', 'floor', 'shop_no', 'reason', 'actor', 'correction'].map(
              (k) => ({ accessorKey: k, header: k.replaceAll('_', ' ') }),
            )}
          />
        )}
      </section>
    </div>
  );
}
type Terms = { id: string; body: string; notes: string; review_flags: string; published: boolean };
export function TermsEditor() {
  const [body, setBody] = useState(''),
    [notes, setNotes] = useState(''),
    [flags, setFlags] = useState(''),
    [publish, setPublish] = useState(false);
  const loaded = useRef<string | undefined>(undefined);
  const keys = useRef({ body: '', key: crypto.randomUUID() });
  const q = useQuery({
    queryKey: ['terms-versions'],
    queryFn: () => api<Page<Terms>>('/terms/versions'),
  });
  const latest = q.data?.items[0];
  useEffect(() => {
    if (latest && loaded.current !== latest.id) {
      loaded.current = latest.id;
      setBody(latest.body);
      setNotes(latest.notes);
      setFlags(latest.review_flags);
      setPublish(false);
    }
  }, [latest]);
  const action = useAction(async () => {
    const payload = {
      body,
      notes,
      review_flags: flags,
      published: publish,
      expected_version: Number(latest?.id ?? 0),
    };
    const hash = JSON.stringify(payload);
    if (keys.current.body !== hash) keys.current = { body: hash, key: crypto.randomUUID() };
    return api('/terms/versions', { method: 'POST', body: payload, key: keys.current.key });
  }, 'Terms version saved');
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  return (
    <section className="panel space-y-5">
      <h2>Sale terms and schedule notes</h2>
      <p className="muted text-sm">
        Manage the terms and payment schedule notes used on customer documents. Published versions
        are saved with each issued document. Later edits apply to newly issued documents.
      </p>
      <p className="text-sm">
        Latest version #{latest?.id ?? 'none'} · {latest?.published ? 'Published' : 'Draft'}
      </p>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await action.mutateAsync();
          } catch {
            /* Keep wording. */
          }
        }}
      >
        <Field label="Terms and conditions">
          <Textarea
            rows={24}
            maxLength={40000}
            minLength={20}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
        <Field label="Schedule notes">
          <Textarea
            rows={9}
            maxLength={4000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>
        <Field
          label="Internal review notes"
          hint="Internal notes are never included in customer documents. Clear them before publishing."
        >
          <Textarea
            rows={4}
            maxLength={4000}
            value={flags}
            onChange={(e) => setFlags(e.target.value)}
          />
        </Field>
        <label className="flex gap-2 items-center text-sm">
          <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
          Publish this version for final sale documents
        </label>
        {action.error && <ErrorState error={action.error} />}
        <Button type="submit" disabled={action.isPending}>
          {action.isPending
            ? 'Saving...'
            : publish
              ? 'Publish terms version'
              : 'Save draft version'}
        </Button>
      </form>
    </section>
  );
}
