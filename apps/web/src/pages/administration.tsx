import { ShopPricing } from '@/components/shop-pricing';
import { Construction, TermsEditor } from '@/components/staged-administration';
import { NativeSelect } from '@/components/ui/native-select';
import { FloorSalesSummary } from '@/components/floor-sales';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Plus, Pencil, Trash2, Play, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { DynamicForm, type FormField } from '@/components/forms';
import {
  PageHeader,
  DataTable,
  Loading,
  ErrorState,
  ActionDialog,
  useAction,
  Status,
  SearchBox,
  useList,
  Money,
} from '@/components/shared';
import { HistoryTable } from '@/components/history';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import {
  floorSchema,
  typeSchema,
  shopSchema,
  businessSchema,
  inviteSchema,
  id,
  positiveAmount,
  amount,
  roles,
  type Page,
  type Lookups,
  type Business,
} from '@aero-group/contracts';
type Row = Record<string, unknown>;
function Configuration({ kind }: { kind: 'floors' | 'customer-types' | 'shops' }) {
  const list = useList(),
    [edit, setEdit] = useState<Row | null | undefined>(undefined),
    [bulk, setBulk] = useState(false),
    [deleting, setDeleting] = useState<Row | null>(null);
  const lookup = useQuery({ queryKey: ['lookups'], queryFn: () => api<Lookups>('/lookups') });
  const q = useQuery({
    queryKey: ['config', kind, list.search.toString()],
    queryFn: async () => {
      const r = await api<Row[] | Page<Row>>(`/${kind}?${list.search.toString()}`);
      return Array.isArray(r) ? { items: r, total: r.length, page: 1, pageSize: 100 } : r;
    },
  });
  const action = useAction((body: unknown) =>
    api(`/${kind}${edit ? '/' + edit.id : ''}`, { method: edit ? 'PATCH' : 'POST', body }),
  );
  const bulkAction = useAction(
    (body: unknown) => api('/shops/bulk', { method: 'POST', body }),
    'Shops created',
  );
  const remove = useAction(
    () => api(`/customer-types/${deleting?.id}`, { method: 'DELETE' }),
    'Customer type deleted',
  );
  const fields: FormField[] =
    kind === 'floors'
      ? [
          { name: 'code', label: 'Short code' },
          { name: 'name', label: 'Floor name' },
          { name: 'sort_order', label: 'Display order', type: 'number', numeric: true },
        ]
      : kind === 'customer-types'
        ? [
            { name: 'name', label: 'Type name', wide: true },
            { name: 'description', label: 'Description', nullable: true, wide: true },
            {
              name: 'grace_days',
              label: 'Grace days',
              type: 'number',
              numeric: true,
              nullable: true,
              hint: 'Blank uses the default setting.',
            },
            {
              name: 'late_fee_pct_month',
              label: 'Monthly late fee (%)',
              type: 'number',
              numeric: true,
              nullable: true,
              hint: 'Blank uses the default setting.',
            },
          ]
        : [
            ...(!edit ? [{ name: 'shop_no', label: 'Shop number' }] : []),
            {
              name: 'floor_id',
              label: 'Floor',
              type: 'select' as const,
              numeric: true,
              options: lookup.data?.floors.map((f) => ({ value: f.id, label: f.name })),
            },
            { name: 'area_sqft', label: 'Area (square feet)', type: 'number' },
            { name: 'rate_per_sqft', label: 'Rate per square foot (PKR)', type: 'number' },
            {
              name: 'dimensions',
              label: 'Dimensions',
              nullable: true,
              hint: 'Display only; square-foot area determines price.',
            },
            {
              name: 'is_corner',
              label: 'Corner shop',
              type: 'select',
              options: [
                { value: 'false', label: 'No' },
                { value: 'true', label: 'Yes' },
              ],
            },
            {
              name: 'is_road_facing',
              label: 'Road facing',
              type: 'select',
              options: [
                { value: 'false', label: 'No' },
                { value: 'true', label: 'Yes' },
              ],
            },
            ...(edit
              ? [
                  {
                    name: 'reason',
                    label: 'Reason for inventory/pricing change',
                    type: 'textarea' as const,
                  },
                ]
              : []),
          ];
  const schema =
    kind === 'floors'
      ? floorSchema
      : kind === 'customer-types'
        ? typeSchema
        : edit
          ? shopSchema
              .omit({ shop_no: true })
              .extend({ reason: z.string().trim().min(3).max(1000) })
          : shopSchema;
  const columns =
    kind === 'floors'
      ? ['code', 'name', 'sort_order']
      : kind === 'customer-types'
        ? ['name', 'grace_days', 'late_fee_pct_month', 'customers']
        : [
            'shop_no',
            'floor',
            'area_sqft',
            'rate_per_sqft',
            'list_price',
            'is_corner',
            'is_road_facing',
            'status',
          ];
  return (
    <>
      <div className="filterbar">
        {kind === 'shops' && (
          <SearchBox
            value={list.q}
            onChange={(v) => list.change('q', v)}
            placeholder="Find shop…"
          />
        )}
        <div className="ml-auto flex gap-2">
          {kind === 'shops' && (
            <Button variant="outline" onClick={() => setBulk(true)}>
              Add multiple shops
            </Button>
          )}
          <Button
            disabled={kind === 'customer-types' && (q.data?.total || 0) >= 3}
            onClick={() => setEdit(null)}
          >
            <Plus size={16} />
            Add {kind === 'customer-types' ? 'type' : kind === 'floors' ? 'floor' : 'shop'}
          </Button>
        </div>
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <DataTable
          data={q.data}
          onPage={kind === 'shops' ? (p) => list.change('page', String(p)) : undefined}
          columns={[
            ...columns.map((key) => ({
              accessorKey: key,
              header:
                { is_corner: 'Corner shop', is_road_facing: 'Road facing' }[key] ||
                key.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
              cell: ({ row }: { row: { original: Row } }) =>
                key === 'status' ? (
                  <Status value={String(row.original[key])} />
                ) : key.startsWith('is_') ? (
                  row.original[key] ? (
                    'Yes'
                  ) : (
                    'No'
                  )
                ) : (
                  String(row.original[key] ?? 'Default')
                ),
            })),
            {
              id: 'edit',
              header: '',
              cell: ({ row }) => (
                <div className="row-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={false}
                    onClick={() => setEdit(row.original)}
                  >
                    <Pencil size={14} />
                    Edit
                  </Button>
                  {kind === 'customer-types' && (
                    <Button
                      variant="ghost"
                      size="icon"
                      disabled={Number(row.original.customers) > 0}
                      aria-label={`Delete ${row.original.name}`}
                      onClick={() => setDeleting(row.original)}
                    >
                      <Trash2 size={14} />
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}{' '}
      {edit !== undefined && (
        <ActionDialog
          open
          onOpenChange={(v) => !v && setEdit(undefined)}
          title={`${edit ? 'Edit' : 'Add'} ${kind === 'customer-types' ? 'customer type' : kind === 'floors' ? 'floor' : 'shop'}`}
        >
          {kind === 'shops' && edit && <RateHistory shop={Number(edit.id)} />}
          <DynamicForm
            key={String(edit?.id || 'new')}
            schema={schema}
            fields={
              kind === 'shops' && edit?.status !== 'available' && edit
                ? fields.filter((f) =>
                    [
                      'rate_per_sqft',
                      'is_corner',
                      'reason',
                      'dimensions',
                      'is_road_facing',
                    ].includes(f.name),
                  )
                : fields
            }
            defaults={
              edit
                ? kind === 'shops'
                  ? {
                      ...edit,
                      is_corner: String(!!edit.is_corner),
                      is_road_facing: String(!!edit.is_road_facing),
                    }
                  : edit
                : {
                    sort_order: 0,
                    floor_id: lookup.data?.floors[0]?.id,
                    is_corner: 'false',
                    is_road_facing: 'false',
                  }
            }
            onSubmit={async (data) => {
              await action.mutateAsync(
                kind === 'shops' && edit && edit.status !== 'available'
                  ? {
                      rate_per_sqft: data.rate_per_sqft,
                      dimensions: data.dimensions,
                      is_road_facing: data.is_road_facing,
                      is_corner: data.is_corner,
                      reason: data.reason,
                    }
                  : data,
              );
              setEdit(undefined);
            }}
            onCancel={() => setEdit(undefined)}
          />
        </ActionDialog>
      )}
      {bulk && (
        <ActionDialog
          open
          onOpenChange={setBulk}
          title="Add shops in bulk"
          description="Shop numbers use the floor code and a sequential number, such as B-01."
        >
          <DynamicForm
            schema={z.object({
              floor_id: id,
              start: z.coerce.number().int().min(1),
              count: z.coerce.number().int().min(1).max(100),
              area_sqft: positiveAmount,
              rate_per_sqft: amount,
            })}
            fields={[
              {
                name: 'floor_id',
                label: 'Floor',
                type: 'select',
                numeric: true,
                options: lookup.data?.floors.map((f) => ({ value: f.id, label: f.name })),
              },
              { name: 'start', label: 'First number', type: 'number', numeric: true },
              { name: 'count', label: 'Number of shops', type: 'number', numeric: true },
              { name: 'area_sqft', label: 'Area each (sq ft)', type: 'number' },
              { name: 'rate_per_sqft', label: 'Rate per sq ft (PKR)', type: 'number' },
            ]}
            defaults={{ floor_id: lookup.data?.floors[0]?.id, start: 1, count: 5 }}
            onSubmit={async (data) => {
              await bulkAction.mutateAsync(data);
              setBulk(false);
            }}
          />
        </ActionDialog>
      )}
      {deleting && (
        <ActionDialog
          open
          onOpenChange={(v) => !v && setDeleting(null)}
          title="Delete customer type"
          description={`Delete ${deleting.name}? Only unused types can be deleted.`}
        >
          <DynamicForm
            schema={z.object({})}
            fields={[]}
            submit="Delete type"
            onSubmit={async () => {
              await remove.mutateAsync();
              setDeleting(null);
            }}
          />
        </ActionDialog>
      )}
    </>
  );
}
function Rules() {
  const [edit, setEdit] = useState<Row | null>(null);
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<Row[]>('/settings') });
  const action = useAction((body: unknown) =>
    api(`/settings/${edit?.key}`, { method: 'PUT', body }),
  );
  return (
    <>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <DataTable
          data={{ items: q.data || [], total: q.data?.length || 0, page: 1, pageSize: 100 }}
          columns={[
            { accessorKey: 'key', header: 'Setting' },
            {
              accessorKey: 'note',
              header: 'Purpose',
              cell: ({ row }) => (
                <span className="whitespace-normal">{String(row.original.note)}</span>
              ),
            },
            { accessorKey: 'value', header: 'Value' },
            {
              id: 'edit',
              header: '',
              cell: ({ row }) => (
                <Button size="sm" variant="ghost" onClick={() => setEdit(row.original)}>
                  Edit
                </Button>
              ),
            },
          ]}
        />
      )}{' '}
      {edit && (
        <ActionDialog
          open
          onOpenChange={(v) => !v && setEdit(null)}
          title="Edit business rule"
          description={String(edit.note)}
        >
          <DynamicForm
            schema={z.object({ value: z.string().min(1) })}
            fields={[{ name: 'value', label: String(edit.key), type: 'number' }]}
            defaults={edit}
            onSubmit={async (data) => {
              await action.mutateAsync(data);
              setEdit(null);
            }}
          />
        </ActionDialog>
      )}
    </>
  );
}
function StaffAdmin() {
  const list = useList(),
    [adding, setAdding] = useState(false),
    [inviteDefaults, setInviteDefaults] = useState<Row | null>(null),
    [edit, setEdit] = useState<Row | null>(null);
  const q = useQuery({
    queryKey: ['staff', list.search.toString()],
    queryFn: () => api<Page<Row>>('/staff?' + list.search.toString()),
  });
  const action = useAction(
    (body: unknown) =>
      api(edit ? `/staff/${edit.id}` : '/staff/invite', { method: edit ? 'PATCH' : 'POST', body }),
    edit ? 'Staff account updated' : 'Staff invitation sent',
  );
  return (
    <>
      <div className="filterbar">
        <SearchBox
          value={list.q}
          onChange={(v) => list.change('q', v)}
          placeholder="Search staff…"
        />
        <Button
          className="ml-auto"
          onClick={() => {
            setInviteDefaults(null);
            setAdding(true);
          }}
        >
          <Plus size={16} />
          Invite staff
        </Button>
      </div>
      {q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <DataTable
          data={q.data}
          onPage={(p) => list.change('page', String(p))}
          columns={[
            { accessorKey: 'name', header: 'Name' },
            { accessorKey: 'email', header: 'Email' },
            { accessorKey: 'role', header: 'Role' },
            {
              id: 'active',
              header: 'Status',
              cell: ({ row }) => <Status value={row.original.active ? 'active' : 'inactive'} />,
            },
            {
              id: 'edit',
              header: '',
              cell: ({ row }) => (
                <div className="row-actions">
                  {!row.original.invited && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setInviteDefaults(row.original);
                        setAdding(true);
                      }}
                    >
                      Invite
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setEdit(row.original)}>
                    Edit access
                  </Button>
                </div>
              ),
            },
          ]}
        />
      )}{' '}
      {(adding || edit) && (
        <ActionDialog
          open
          onOpenChange={(v) => {
            if (!v) {
              setAdding(false);
              setEdit(null);
            }
          }}
          title={edit ? 'Edit staff access' : 'Invite staff'}
          description="Only administrators can manage staff roles and activation."
        >
          <DynamicForm
            schema={edit ? z.object({ role: z.enum(roles), active: z.boolean() }) : inviteSchema}
            fields={[
              ...(!edit
                ? [
                    { name: 'name', label: 'Full name' },
                    { name: 'email', label: 'Email address', type: 'email' as const },
                  ]
                : []),
              {
                name: 'role',
                label: 'Role',
                type: 'select',
                options: roles.map((r) => ({ value: r, label: r[0].toUpperCase() + r.slice(1) })),
              },
              ...(edit
                ? [{ name: 'active', label: 'Active account', type: 'checkbox' as const }]
                : []),
            ]}
            defaults={edit || inviteDefaults || { role: 'officer' }}
            onSubmit={async (data) => {
              await action.mutateAsync(data);
              setAdding(false);
              setEdit(null);
            }}
          />
        </ActionDialog>
      )}
    </>
  );
}
function BusinessSettings() {
  const { brand } = useSession();
  const action = useAction(
    (body: unknown) => api('/business', { method: 'PATCH', body }),
    'Company information updated',
  );
  return (
    <section className="panel max-w-3xl">
      <h2 className="mb-2">Company information</h2>
      <p className="muted text-sm mb-6">
        Published contact information used throughout the app and in reminder emails.
      </p>
      <DynamicForm
        schema={businessSchema}
        fields={[
          { name: 'organization', label: 'Organization name', wide: true },
          { name: 'description', label: 'Description', type: 'textarea', wide: true },
          { name: 'website', label: 'Website (HTTPS)' },
          { name: 'email', label: 'Support email', type: 'email' },
          { name: 'phone', label: 'Telephone' },
          { name: 'mobile', label: 'Mobile' },
          { name: 'address', label: 'Office address', type: 'textarea', wide: true },
        ]}
        defaults={brand}
        onSubmit={(data) => action.mutateAsync(data)}
      />
    </section>
  );
}
function Reminders() {
  const list = useList();
  const q = useQuery({
    queryKey: ['reminders', list.search.toString()],
    queryFn: () => api<Page<Row>>('/reminders?' + list.search.toString()),
  });
  return (
    <>
      <div className="notice mb-5">
        Email delivery uses the configured mailbox. SMS and WhatsApp are demos; “simulated” means no
        message was delivered. Uncertain SMTP results require review before retrying.
      </div>
      <div className="filterbar">
        <SearchBox
          value={list.q}
          onChange={(v) => list.change('q', v)}
          placeholder="Find customer reminders…"
        />
        <label className="field">
          <span>Reminder status</span>
          <NativeSelect
            aria-label="Reminder status"
            value={list.search.get('status') || ''}
            onChange={(e) => list.change('status', e.target.value)}
          >
            <option value="">All statuses</option>
            {['queued', 'processing', 'sent', 'failed', 'skipped', 'simulated', 'uncertain'].map(
              (v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ),
            )}
          </NativeSelect>
        </label>
      </div>
      {q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <HistoryTable
          kind="reminders"
          data={q.data}
          onPage={(p) => list.change('page', String(p))}
        />
      )}
    </>
  );
}
function Operations() {
  const [operation, setOperation] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['operations'],
    queryFn: () => api<{ jobs: Row[]; emailEnabled: boolean; jobsEnabled: boolean }>('/operations'),
  });
  const action = useAction(
    () =>
      api(operation === 'nightly' ? '/jobs/nightly' : '/reminders/dispatch', {
        method: 'POST',
        body: {},
      }),
    'Processing finished',
  );
  return (
    <>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <>
          <div className="notice mb-5">
            Jobs: {q.data?.jobsEnabled ? 'enabled' : 'disabled'} · Email:{' '}
            {q.data?.emailEnabled ? 'enabled' : 'disabled'}. Keep both disabled until migration
            reconciliation and email configuration are complete.
          </div>
          <div className="page-actions mb-5">
            <Button disabled={!q.data?.jobsEnabled} onClick={() => setOperation('nightly')}>
              <Play size={16} />
              Run nightly processing
            </Button>
            <Button
              variant="outline"
              disabled={!q.data?.jobsEnabled || !q.data.emailEnabled}
              onClick={() => setOperation('dispatch')}
            >
              <Send size={16} />
              Dispatch queued email
            </Button>
          </div>
          <DataTable
            data={{
              items: q.data?.jobs || [],
              total: q.data?.jobs.length || 0,
              page: 1,
              pageSize: 20,
            }}
            columns={[
              { accessorKey: 'kind', header: 'Job' },
              {
                accessorKey: 'started_at',
                header: 'Started',
                cell: ({ row }) =>
                  new Date(String(row.original.started_at)).toLocaleString('en-PK', {
                    timeZone: 'Asia/Karachi',
                  }),
              },
              {
                accessorKey: 'finished_at',
                header: 'Finished',
                cell: ({ row }) => (row.original.finished_at ? 'Finished' : 'Running'),
              },
              {
                accessorKey: 'error',
                header: 'Error',
                cell: ({ row }) => String(row.original.error || '—'),
              },
            ]}
          />
        </>
      )}
      {operation && (
        <ActionDialog
          open
          onOpenChange={(v) => !v && setOperation(null)}
          title={operation === 'nightly' ? 'Run nightly processing' : 'Dispatch queued reminders'}
          description="This processes real database records. Continue only after reviewing the current operational state."
        >
          <DynamicForm
            fields={[]}
            schema={z.object({})}
            onSubmit={async () => {
              await action.mutateAsync();
              setOperation(null);
            }}
            submit="Run processing"
          />
        </ActionDialog>
      )}
    </>
  );
}
export default function Administration() {
  const { user } = useSession();
  const [search, setSearch] = useSearchParams();
  const tab = search.get('tab') || 'floors';
  const tabs = [
    ['floors', 'Floors'],
    ['customer-types', 'Customer types'],
    ['shops', 'Shops'],
    ['rules', 'Business rules'],
    ['reminders', 'Reminders'],
    ['operations', 'Operations'],
    ...(user?.role === 'admin'
      ? [
          ['staff', 'Staff'],
          ['business', 'Company'],
          ['construction', 'Construction'],
          ['terms', 'Sale terms'],
        ]
      : []),
  ];
  if (!user || !['admin', 'manager'].includes(user.role))
    return <ErrorState error={new Error('Your role cannot access administration')} />;
  const active = tabs.some(([v]) => v === tab) ? tab : 'floors';
  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Workspace settings"
        description="Manage inventory, business rules, and your team’s access."
      />
      <Tabs value={active} onValueChange={(v) => setSearch({ tab: v })}>
        <TabsList className="flex-wrap h-auto gap-1 mb-6">
          {tabs.map(([value, label]) => (
            <TabsTrigger key={value} value={value}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {['floors', 'customer-types', 'shops'].map((v) => (
          <TabsContent key={v} value={v}>
            {v === 'shops' && <ShopPricing />}
            <Configuration key={v} kind={v as 'floors' | 'customer-types' | 'shops'} />
          </TabsContent>
        ))}
        <TabsContent value="rules">
          <Rules />
        </TabsContent>
        <TabsContent value="reminders">
          <Reminders />
        </TabsContent>
        <TabsContent value="operations">
          <Operations />
        </TabsContent>
        {user.role === 'admin' && (
          <>
            <TabsContent value="construction">
              <Construction />
            </TabsContent>
            <TabsContent value="terms">
              <TermsEditor />
            </TabsContent>
            <TabsContent value="staff">
              <StaffAdmin />
            </TabsContent>
            <TabsContent value="business">
              <BusinessSettings />
            </TabsContent>
          </>
        )}
      </Tabs>
      <div className="floor-stock-section">
        <FloorSalesSummary />
      </div>
    </>
  );
}

function RateHistory({ shop }: { shop: number }) {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['shop-rate-history', shop, page],
    queryFn: () => api<Page<Row>>(`/shops/${shop}/rate-history?page=${page}`),
  });
  return (
    <details>
      <summary>Inventory rate history</summary>
      {q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <DataTable
          data={q.data}
          loading={q.isFetching}
          onPage={setPage}
          columns={[
            { accessorKey: 'created_at', header: 'Changed' },
            { accessorKey: 'old_rate', header: 'Previous rate' },
            { accessorKey: 'new_rate', header: 'New rate' },
            { accessorKey: 'reason', header: 'Reason' },
          ]}
        />
      )}
    </details>
  );
}
