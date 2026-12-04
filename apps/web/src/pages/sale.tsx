import { SaleDocuments } from '@/components/sale-documents';
import { SaleVersions } from '@/components/sale-revision';
import { PaymentActions } from '@/components/payment-review';
import { PdfActions } from '@/components/pdf-actions';
import { PaymentScheduleTable, ScheduleSummary } from '@/components/payment-schedule';
import { useState } from 'react';
import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { WalletCards, PhoneCall, Mail, MessageCircle, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import {
  PageHeader,
  Loading,
  ErrorState,
  Money,
  Status,
  ActionDialog,
  useAction,
} from '@/components/shared';
import { DynamicForm, type FormField, type FormSchema } from '@/components/forms';
import { HistoryTable } from '@/components/history';
import { api } from '@/lib/api';
import { day, percent } from '@/lib/utils';
import { useSession } from '@/lib/session';
import {
  canManage,
  canReceive,
  followupSchema,
  reasonSchema,
  positiveAmount,
  isSpecialPlan,
  type SaleDetail,
  type Page,
} from '@aero-group/contracts';
type Operation = {
  title: string;
  description: string;
  path: string;
  fields: FormField[];
  schema: FormSchema;
  defaults?: Record<string, unknown>;
  cancel?: boolean;
};
export default function SalePage() {
  const { id } = useParams(),
    { user } = useSession(),
    navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const tab = search.get('tab') || (search.get('created') ? 'documents' : 'schedule'),
    page = Number(search.get('page') || 1);
  const [operation, setOperation] = useState<Operation | null>(null);
  const isReminder = operation?.path.endsWith('/remind');
  const reminder = useQuery({
    queryKey: ['reminder-preview', id, operation?.defaults?.channel],
    queryFn: ({ signal }) =>
      api<{
        message: string;
        email: string | null;
        phone: string | null;
        whatsapp: string | null;
        opt_out: boolean;
      }>(`/sales/${id}/reminder-preview`, { signal }),
    enabled: !!isReminder,
  });
  const q = useQuery({
    queryKey: ['sale', Number(id)],
    queryFn: ({ signal }) => api<SaleDetail>(`/sales/${id}`, { signal }),
  });
  const history = useQuery({
    queryKey: ['sale-history', id, tab, page],
    queryFn: () => api<Page<Record<string, unknown>>>(`/sales/${id}/${tab}?page=${page}`),
    enabled: !['schedule', 'versions', 'documents'].includes(tab),
  });
  const action = useAction(
    async (body: unknown) => {
      if (!operation) return;
      const result = await api(operation.path, { method: 'POST', body });
      if (operation.cancel) navigate('/sales');
      return result;
    },
    operation?.title.includes('Demo')
      ? 'Demo recorded; no message was sent'
      : operation?.title.includes('email')
        ? 'Email reminder queued'
        : 'Changes saved',
  );
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const d = q.data!,
    s = d.sale,
    manager = user && canManage(user.role),
    cashier = user && canReceive(user.role),
    active = s.status !== 'complete';
  const reasonField: FormField = { name: 'reason', label: 'Reason', type: 'textarea', wide: true };
  const remind = (channel: string) =>
    setOperation({
      title:
        channel === 'email'
          ? 'Queue email reminder'
          : `Demo ${channel === 'sms' ? 'SMS' : 'WhatsApp'} reminder`,
      description:
        channel === 'email'
          ? 'Queue a reminder for the oldest unpaid installment. Delivery follows the configured email schedule.'
          : 'This channel is a preview. No SMS or WhatsApp message will be delivered.',
      path: `/sales/${id}/remind`,
      fields: [],
      schema: z.object({ channel: z.enum(['email', 'sms', 'whatsapp']) }),
      defaults: { channel },
    });
  return (
    <>
      <PageHeader
        eyebrow={`Sale #${id} · ${s.floor}`}
        title={`Shop ${s.shop_no}`}
        description={`${s.customer} · ${s.customer_type} · ${s.officer}`}
        actions={
          <>
            {user && ['admin', 'manager', 'officer'].includes(user.role) && (
              <Button variant="outline" asChild>
                <Link to={`/customers/${s.customer_id}?tab=sales&edit_sale=${s.sale_id}`}>
                  Change discount / payment plan
                </Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link to={`/customers/${s.customer_id}`}>Customer profile</Link>
            </Button>
            {active && cashier && (
              <Button asChild>
                <Link to={`/payments/new?sale_id=${id}`}>
                  <WalletCards size={16} />
                  Receive payment
                </Link>
              </Button>
            )}
          </>
        }
      />
      <div className="flex items-center gap-4 flex-wrap">
        <Status value={s.status} days={s.max_days_late} />
        {isSpecialPlan(s.staged_plan) && <strong className="text-sm">Special sale</strong>}
        <span className="muted text-sm">
          Sold {day(s.sold_on)} · Next due {day(s.next_due)} · {s.grace_days} grace days
        </span>
      </div>
      <div className="summary-strip">
        {[
          ['Original property price', s.list_price],
          ['Discount', percent(s.discount_pct)],
          ...(s.discount_basis === 'booking' ? [['Booking amount', s.booking_gross]] : []),
          [
            s.discount_basis === 'booking' ? 'Discount on booking' : 'Percentage discount',
            s.percentage_discount_amount ?? s.discount_amount,
          ],
          ['Additional discount', s.additional_discount_amount ?? '0'],
          ['Total discount', s.discount_amount],
          ['Corner premium', s.corner_premium_amount ?? '0'],
          ['Road-facing ' + (s.road_facing_direction || 'premium'), s.road_facing_amount ?? '0'],
          ['Due this month', s.due_this_month ?? '0'],
          ['Earlier unpaid', s.earlier_unpaid ?? '0'],
          ['This month only', s.month_unpaid ?? '0'],
          ['Net sale price', s.net_price],
          ['Principal recovered', s.received],
          ['Principal balance', s.balance],
          ['Outstanding fees', s.fee_due],
        ].map(([label, value]) => (
          <div key={label} className="summary-item">
            <span>{label}</span>
            {label === 'Discount' ? (
              <span className="money">{value}</span>
            ) : (
              <Money value={value} />
            )}
          </div>
        ))}
      </div>
      {active && (
        <div className="page-actions mb-7">
          <Button
            variant="outline"
            onClick={() =>
              setOperation({
                title: 'Log a follow-up',
                description: 'Record the conversation and any promise to pay.',
                path: '/followups',
                schema: followupSchema,
                defaults: { sale_id: Number(id), channel: 'call' },
                fields: [
                  {
                    name: 'channel',
                    label: 'Contact method',
                    type: 'select',
                    options: ['call', 'visit', 'sms', 'whatsapp', 'note'].map((v) => ({
                      value: v,
                      label: v,
                    })),
                  },
                  { name: 'outcome', label: 'Outcome' },
                  { name: 'promise_date', label: 'Promise date', type: 'date', optional: true },
                  {
                    name: 'promise_amount',
                    label: 'Promise amount',
                    type: 'number',
                    optional: true,
                  },
                  { name: 'note', label: 'Notes', type: 'textarea', optional: true, wide: true },
                ],
              })
            }
          >
            <PhoneCall size={16} />
            Log follow-up
          </Button>
          {!s.opt_out && (
            <>
              <Button variant="outline" onClick={() => remind('email')}>
                <Mail size={16} />
                Email reminder
              </Button>
              <Button variant="ghost" onClick={() => remind('whatsapp')}>
                <MessageCircle size={16} />
                WhatsApp demo
              </Button>
              <Button variant="ghost" onClick={() => remind('sms')}>
                SMS demo
              </Button>
            </>
          )}
          {manager && (
            <Button
              variant="ghost"
              className="text-destructive ml-auto"
              onClick={() =>
                setOperation({
                  title: 'Cancel sale',
                  description:
                    'This frees the shop and removes the sale from recovery. Refunds are not calculated. Enter a reason to continue.',
                  path: `/sales/${id}/cancel`,
                  schema: reasonSchema,
                  fields: [reasonField],
                  cancel: true,
                })
              }
            >
              <XCircle size={16} />
              Cancel sale
            </Button>
          )}
        </div>
      )}
      <Tabs value={tab} onValueChange={(v) => setSearch({ tab: v })}>
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="schedule">Payment schedule</TabsTrigger>
          <TabsTrigger value="documents">Sale documents & notes</TabsTrigger>
          <TabsTrigger value="versions">Price / schedule history</TabsTrigger>
          <TabsTrigger value="receipts">Receipts</TabsTrigger>
          <TabsTrigger value="followups">Follow-ups</TabsTrigger>
          <TabsTrigger value="reminders">Reminders</TabsTrigger>
        </TabsList>
        <TabsContent value="schedule" className="tabs-panel">
          <div className="flex items-center justify-between gap-4 flex-wrap mb-4">
            <div>
              <h2 className="font-semibold">Payment schedule</h2>
              <p className="muted text-sm">
                Current payment position - version {s.revision}. Paid history is retained; fees are
                separate.
              </p>
            </div>
            <PdfActions kind="schedule" filters={{ sale_id: id }} />
          </div>
          <ScheduleSummary
            totals={
              d.schedule_totals || {
                scheduled: s.net_price,
                paid: s.received,
                remaining: s.balance,
                fees: s.fee_due,
              }
            }
          />
          <PaymentScheduleTable
            data={{
              items: d.schedule,
              total: d.schedule.length,
              page: 1,
              pageSize: Math.max(1, d.schedule.length),
            }}
            actions={(row) =>
              manager && Number(row.fee_due) > 0 ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setOperation({
                      title: 'Waive late fee',
                      description: `Outstanding fee: ${row.fee_due} PKR. A reason is required.`,
                      path: `/fees/${row.fee_id}/waive`,
                      schema: reasonSchema.extend({ amount: positiveAmount }),
                      defaults: { amount: row.fee_due },
                      fields: [
                        { name: 'amount', label: 'Waiver amount', type: 'number' },
                        reasonField,
                      ],
                    })
                  }
                >
                  Waive
                </Button>
              ) : null
            }
          />
        </TabsContent>
        <TabsContent value="documents">
          <SaleDocuments sale={s} />
        </TabsContent>
        <TabsContent value="versions">
          <SaleVersions sale={Number(id)} />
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
                actions={(r) => (kind === 'receipts' ? <PaymentActions receipt={r} /> : undefined)}
              />
            )}
          </TabsContent>
        ))}
      </Tabs>
      {operation && (
        <ActionDialog
          open
          onOpenChange={(v) => !v && setOperation(null)}
          title={operation.title}
          description={operation.description}
        >
          {isReminder &&
            (reminder.isPending ? (
              <Loading />
            ) : reminder.error ? (
              <ErrorState error={reminder.error} retry={() => reminder.refetch()} />
            ) : (
              <div className="rounded-lg border bg-secondary p-4 space-y-3">
                <p className="text-xs muted">
                  {operation.defaults?.channel === 'email'
                    ? `To: ${reminder.data.email || 'No email address — add one to the customer profile'}`
                    : 'Simulation only — no delivery'}
                </p>
                <p className="text-sm leading-6 whitespace-pre-wrap">{reminder.data.message}</p>
                {reminder.data.opt_out && (
                  <p className="text-destructive text-sm">
                    This customer has opted out of reminders.
                  </p>
                )}
                <p className="text-xs muted">
                  Amounts and eligibility are checked again before dispatch.
                </p>
              </div>
            ))}
          {(!isReminder || reminder.data) && (
            <DynamicForm
              schema={operation.schema}
              fields={operation.fields}
              defaults={operation.defaults}
              submit="Confirm"
              onSubmit={async (body) => {
                await action.mutateAsync(body);
                setOperation(null);
              }}
              onCancel={() => setOperation(null)}
            />
          )}
        </ActionDialog>
      )}
    </>
  );
}
