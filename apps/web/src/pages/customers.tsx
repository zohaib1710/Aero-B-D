import { ApplicationParticulars } from '@/components/application-particulars';
import type { ApplicationDetails } from '@aero-group/contracts';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Pencil, Mail, Phone, MapPin, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { DynamicForm, type FormField } from '@/components/forms';
import {
  PageHeader,
  ErrorState,
  Loading,
  DataTable,
  SearchBox,
  useList,
  ActionDialog,
  useAction,
  Money,
  Empty,
  Status,
} from '@/components/shared';
import { SalesTable } from '@/components/sales-table';
import { ProfileSaleRevision } from '@/components/sale-revision';
import { HistoryTable } from '@/components/history';
import { CustomerSchedules } from '@/components/payment-schedule';
import { api, params } from '@/lib/api';
import { day } from '@/lib/utils';
import { useSession } from '@/lib/session';
import {
  customerSchema,
  type Customer,
  type Lookups,
  type Page,
  type Sale,
} from '@aero-group/contracts';
export function CustomerEditor({
  customer,
  onClose,
}: {
  customer?: Customer;
  onClose: () => void;
}) {
  const [application, setApplication] = useState<ApplicationDetails>(
    customer?.application_details || { residential_address: customer?.address || '' },
  );
  const lookups = useQuery({ queryKey: ['lookups'], queryFn: () => api<Lookups>('/lookups') });
  const action = useAction(
    (body: unknown) =>
      api(customer ? `/customers/${customer.id}` : '/customers', {
        method: customer ? 'PATCH' : 'POST',
        body,
      }),
    customer ? 'Customer updated' : 'Customer created',
  );
  const fields: FormField[] = [
    { name: 'name', label: 'Full name', wide: true },
    {
      name: 'type_id',
      label: 'Customer type',
      type: 'select',
      numeric: true,
      options: lookups.data?.types.map((t) => ({ value: t.id, label: t.name })),
    },
    { name: 'cnic', label: 'CNIC / NICOP', nullable: true, placeholder: '42101-1234567-1' },
    { name: 'phone', label: 'Mobile number', nullable: true },
    {
      name: 'whatsapp',
      label: 'WhatsApp',
      nullable: true,
      hint: 'Blank uses the phone number for new customers.',
    },
    {
      name: 'email',
      label: 'Email address',
      type: 'email',
      nullable: true,
      hint: 'Used for payment reminders.',
    },
    { name: 'opt_out', label: 'Stop all customer reminders', type: 'checkbox' },
    { name: 'address', label: 'Address', type: 'textarea', nullable: true, wide: true },
  ];
  return (
    <ActionDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={customer ? 'Edit customer' : 'Add a customer'}
      description="Keep contact details accurate so your team can follow up confidently."
    >
      {lookups.isPending ? (
        <Loading />
      ) : lookups.error ? (
        <ErrorState error={lookups.error} />
      ) : (
        <>
          <DynamicForm
            schema={customerSchema}
            fields={fields}
            defaults={
              customer ? { ...customer } : { type_id: lookups.data?.types[0]?.id, opt_out: false }
            }
            onSubmit={async (data) => {
              await action.mutateAsync({ ...data, application_details: application });
              onClose();
            }}
            onCancel={onClose}
          >
            <ApplicationParticulars value={application} onChange={setApplication} />
          </DynamicForm>
        </>
      )}
    </ActionDialog>
  );
}
export default function CustomersPage() {
  const list = useList();
  const [adding, setAdding] = useState(false);
  const query = useQuery({
    queryKey: ['customers', list.search.toString()],
    queryFn: ({ signal }) =>
      api<Page<Customer>>('/customers?' + list.search.toString(), { signal }),
    placeholderData: (previous) => previous,
  });
  return (
    <>
      <PageHeader
        eyebrow="Customer relationships"
        title="Customers"
        description="One shared directory. Every customer’s story, in one place."
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus size={16} />
            Add customer
          </Button>
        }
      />
      <div className="filterbar">
        <SearchBox
          value={list.q}
          onChange={(v) => list.change('q', v)}
          placeholder="Search name, CNIC or phone…"
        />
        <span className="text-xs muted ml-auto">Shared staff directory</span>
      </div>
      {query.error ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        <DataTable
          data={query.data}
          loading={query.isFetching}
          onPage={(p) => list.change('page', String(p))}
          sort={list.search.get('sort') || 'name'}
          sortDirection={list.search.get('direction') === 'desc' ? 'desc' : 'asc'}
          onSort={list.sortBy}
          columns={[
            {
              accessorKey: 'name',
              header: 'Customer',
              cell: ({ row }) => (
                <div>
                  <Link className="record-link" to={`/customers/${row.original.id}`}>
                    {row.original.name}
                  </Link>
                  <div className="record-secondary">Customer #{row.original.id}</div>
                </div>
              ),
            },
            {
              accessorKey: 'type',
              header: 'Type',
              cell: ({ row }) => <Status value={row.original.customer_type} />,
            },
            {
              accessorKey: 'phone',
              header: 'Phone',
              enableSorting: false,
              cell: ({ row }) => row.original.phone || '—',
            },
            {
              accessorKey: 'email',
              header: 'Email',
              enableSorting: false,
              cell: ({ row }) => row.original.email || <span className="muted">Not provided</span>,
            },
            {
              accessorKey: 'cnic',
              header: 'CNIC',
              enableSorting: false,
              cell: ({ row }) => row.original.cnic || '—',
            },
            {
              id: 'profile',
              header: '',
              enableHiding: false,
              enableSorting: false,
              cell: ({ row }) => (
                <Button asChild variant="ghost" size="sm">
                  <Link to={`/customers/${row.original.id}`}>View profile</Link>
                </Button>
              ),
            },
          ]}
          empty={
            <Empty
              title="No customers found"
              description="Try another search or add your first customer."
            />
          }
        />
      )}{' '}
      {adding && <CustomerEditor onClose={() => setAdding(false)} />}
    </>
  );
}
export function CustomerProfile() {
  const { id } = useParams();
  const { user } = useSession();
  const [edit, setEdit] = useState(false);
  const [search, setSearch] = useSearchParams();
  const tab = search.get('tab') || 'sales',
    page = Number(search.get('page') || 1);
  const editingSale = Number(search.get('edit_sale'));
  const canRevise = !!user && ['admin', 'manager', 'officer'].includes(user.role);
  const detail = useQuery({
    queryKey: ['customer', id],
    queryFn: () =>
      api<{
        customer: Customer;
        summary: {
          sales: number;
          balance: string;
          received: string;
          overdue_amount: string;
          fee_due: string;
          due_this_month?: string;
          earlier_unpaid?: string;
          month_unpaid?: string;
        };
      }>(`/customers/${id}`),
  });
  const sales = useQuery({
    queryKey: ['customer-sales', id, page],
    queryFn: () => api<Page<Sale>>('/sales?' + params({ customer_id: id, page })),
    enabled: tab === 'sales',
  });
  const history = useQuery({
    queryKey: ['customer-history', id, tab, page],
    queryFn: () => api<Page<Record<string, unknown>>>(`/customers/${id}/${tab}?page=${page}`),
    enabled: !['sales', 'schedule', 'application'].includes(tab),
  });
  if (detail.isPending) return <Loading />;
  if (detail.error) return <ErrorState error={detail.error} retry={() => detail.refetch()} />;
  const c = detail.data!.customer,
    summary = detail.data!.summary;
  const contactCard = (
    <aside className="panel contact-card">
      <div className="contact-avatar">
        {c.name
          .split(' ')
          .map((n) => n[0])
          .slice(0, 2)
          .join('')}
      </div>
      <h2>{c.name}</h2>
      <div className="mt-2">
        <Status value={c.customer_type} />
      </div>
      {[
        ['CNIC', c.cnic],
        ['Phone', c.phone],
        ['WhatsApp', c.whatsapp],
        ['Email', c.email],
        ['Address', c.address],
        ['Added', day(c.created_at)],
      ].map(([label, value]) => (
        <div className="contact-field" key={label}>
          <small>{label}</small>
          {value || 'Not provided'}
        </div>
      ))}
      <div className="notice mt-5 !text-xs">
        <Mail size={17} />
        {c.opt_out
          ? 'All customer reminders are disabled.'
          : c.email
            ? 'Email reminders available.'
            : 'Add an email address to enable email reminders.'}
      </div>
    </aside>
  );
  return (
    <>
      <PageHeader
        eyebrow={`Customer #${id}`}
        title={c.name}
        description="Customer profile and financial history"
        actions={
          <>
            {c.can_edit && (
              <Button variant="outline" onClick={() => setEdit(true)}>
                <Pencil size={15} />
                Edit customer
              </Button>
            )}
            {user?.role !== 'accounts' && (
              <Button asChild>
                <Link to={`/sales/new?customer_id=${id}`}>New sale</Link>
              </Button>
            )}
          </>
        }
      />
      <div className={tab === 'schedule' ? 'space-y-6' : 'detail-grid'}>
        {tab === 'schedule' ? (
          <details className="panel">
            <summary className="cursor-pointer font-medium">Customer contact details</summary>
            <div className="mt-4">{contactCard}</div>
          </details>
        ) : (
          contactCard
        )}
        <section>
          <div className="notice !text-xs mb-5">
            <ShieldCheck size={17} />
            Financial figures include only sales you are permitted to access. Principal, fees, and
            advances remain separate.
          </div>
          <div className="summary-strip !mt-0">
            {[
              ['Due this month', summary.due_this_month ?? '0'],
              ['Earlier unpaid', summary.earlier_unpaid ?? '0'],
              ['This month only', summary.month_unpaid ?? '0'],
              ['Principal balance', summary.balance],
              ['Principal recovered', summary.received],
              ['Overdue principal', summary.overdue_amount],
              ['Outstanding fees', summary.fee_due],
            ].map(([label, value]) => (
              <div key={label} className="summary-item">
                <span>{label}</span>
                <Money value={value} />
              </div>
            ))}
          </div>
          <Tabs value={tab} onValueChange={(value) => setSearch({ tab: value })}>
            <TabsList className="flex-wrap h-auto">
              <TabsTrigger value="sales">Sales & shops ({summary.sales})</TabsTrigger>
              <TabsTrigger value="schedule">Payment schedules</TabsTrigger>
              <TabsTrigger value="application">Application particulars</TabsTrigger>
              <TabsTrigger value="receipts">Receipts</TabsTrigger>
              <TabsTrigger value="followups">Follow-ups</TabsTrigger>
              <TabsTrigger value="reminders">Reminders</TabsTrigger>
            </TabsList>
            <TabsContent value="sales" className="tabs-panel">
              {sales.error ? (
                <ErrorState error={sales.error} />
              ) : (
                <SalesTable
                  customerProfile
                  onRevise={
                    canRevise
                      ? (sale) =>
                          setSearch({ tab: 'sales', page: String(page), edit_sale: String(sale) })
                      : undefined
                  }
                  data={sales.data}
                  loading={sales.isFetching}
                  onPage={(p) => setSearch({ tab, page: String(p) })}
                />
              )}
            </TabsContent>
            <TabsContent value="application" className="tabs-panel">
              <section className="panel space-y-4">
                <h2>Application particulars</h2>
                <div className="form-grid">
                  {Object.entries(c.application_details || {})
                    .filter(([k]) => !['values', 'not_applicable'].includes(k))
                    .map(([k, v]) => (
                      <div key={k}>
                        <small className="muted">{k.replaceAll('_', ' ')}</small>
                        <p>
                          {typeof v === 'boolean'
                            ? v
                              ? 'Yes'
                              : 'No'
                            : String(v || 'Not recorded')}
                        </p>
                      </div>
                    ))}
                  {Object.entries(c.application_details?.values || {}).map(([k, v]) => (
                    <div key={k}>
                      <small className="muted">{k.replaceAll('_', ' ')}</small>
                      <p>{v || 'Not recorded'}</p>
                    </div>
                  ))}
                  {c.application_details?.not_applicable?.map((k) => (
                    <div key={k}>
                      <small className="muted">{k.replaceAll('_', ' ')}</small>
                      <p>N/A</p>
                    </div>
                  ))}
                </div>
              </section>
            </TabsContent>
            <TabsContent value="schedule" className="tabs-panel">
              <CustomerSchedules customer={Number(id)} />
            </TabsContent>
            {['receipts', 'followups', 'reminders'].map((kind) => (
              <TabsContent value={kind} className="tabs-panel" key={kind}>
                {history.error ? (
                  <ErrorState error={history.error} />
                ) : (
                  <HistoryTable
                    kind={kind}
                    data={history.data}
                    loading={history.isFetching}
                    onPage={(p) => setSearch({ tab, page: String(p) })}
                  />
                )}
              </TabsContent>
            ))}
          </Tabs>
        </section>
      </div>
      {edit && <CustomerEditor customer={c} onClose={() => setEdit(false)} />}
      {canRevise && Number.isSafeInteger(editingSale) && editingSale > 0 && (
        <ProfileSaleRevision
          sale={editingSale}
          customer={Number(id)}
          onClose={() =>
            setSearch((previous) => {
              const next = new URLSearchParams(previous);
              next.delete('edit_sale');
              return next;
            })
          }
        />
      )}
    </>
  );
}
