import { dashboard } from '../recovery/dashboard.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  Staff,
  AssistantContext,
  AssistantSource,
  AssistantFact,
} from '@aero-group/contracts';
import { query, transaction } from '../../db.js';
import { HttpError } from '../../http.js';
import { assertAccess } from '../sales/repository.js';

export const toolArgs = z
  .object({
    operation: z.enum([
      'dashboard',
      'alerts',
      'customers',
      'customer',
      'sales',
      'sale',
      'schedule',
      'history',
      'help',
    ]),
    id: z.number().int().positive().optional(),
    query: z.string().max(150).optional(),
    page: z.number().int().min(1).max(400).default(1),
    kind: z.enum(['receipts', 'followups', 'reminders']).optional(),
    floor_id: z.number().int().positive().optional(),
    type_id: z.number().int().positive().optional(),
    status: z.enum(['overdue', 'pending', 'complete']).optional(),
  })
  .strict();
export const toolDefinition = {
  type: 'function',
  function: {
    name: 'read_records',
    description:
      'Read authorized Aero Group records. Amounts and totals are authoritative decimal strings. Lists are paginated, up to 25 rows; never treat one page as the complete total. customer returns authorized totals; history and schedule require a sale id. dashboard totals use every dashboard filter; undated work stages are not due. Use help for app instructions.',
    parameters: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: [
            'dashboard',
            'alerts',
            'customers',
            'customer',
            'sales',
            'sale',
            'schedule',
            'history',
            'help',
          ],
        },
        id: { type: 'integer' },
        query: { type: 'string' },
        page: { type: 'integer' },
        kind: { type: 'string', enum: ['receipts', 'followups', 'reminders'] },
        floor_id: { type: 'integer' },
        type_id: { type: 'integer' },
        status: { type: 'string', enum: ['overdue', 'pending', 'complete'] },
      },
      required: ['operation'],
      additionalProperties: false,
    },
  },
};
export async function scopeFingerprint(staff: Staff) {
  const r = (
    await query(
      `SELECT u.role,u.active,u.auth_user_id,
    CASE WHEN u.role='officer' THEN (SELECT COALESCE(string_agg(s.id::text,',' ORDER BY s.id),'') FROM app.sales s WHERE s.officer_id=u.id) ELSE '' END assignments
    FROM app.users u WHERE u.id=$1`,
      [staff.id],
    )
  ).rows[0];
  if (!r?.active || r.auth_user_id !== staff.auth_user_id)
    throw new HttpError(
      403,
      'ACCOUNT_DISABLED',
      'Your staff access has changed. Please sign in again.',
    );
  return createHash('sha256').update(JSON.stringify(r)).digest('hex');
}
export type Evidence = { sources: AssistantSource[]; facts: AssistantFact[]; retrievedAt: string };
export function source(e: Evidence, label: string, href: string) {
  let s = e.sources.find((s) => s.href === href);
  if (!s) {
    s = { id: `S${e.sources.length + 1}`, label, href };
    e.sources.push(s);
  }
  return s.id;
}
function facts(e: Evidence, row: Record<string, unknown>, sourceId: string) {
  for (const [key, label] of Object.entries({
    balance: 'Principal balance',
    received: 'Principal recovered',
    overdue_amount: 'Overdue principal',
    fee_due: 'Outstanding fees',
    late_fees: 'Outstanding fees',
  })) {
    if (
      row[key] !== undefined &&
      e.facts.length < 12 &&
      !e.facts.some((f) => f.sourceId === sourceId && f.label === label)
    )
      e.facts.push({ label, value: String(row[key] ?? '0'), money: true, sourceId });
  }
}
const saleColumns =
  'due_this_month::text,earlier_unpaid::text,month_unpaid::text,sale_id,customer_id,customer,customer_type,shop_no,floor,status,net_price::text,received::text,balance::text,overdue_amount::text,fee_due::text,next_due,max_days_late';
export async function readRecords(
  staff: Staff,
  raw: unknown,
  context: AssistantContext | undefined,
  e: Evidence,
) {
  const a = toolArgs.parse(raw);
  return transaction(
    staff.id,
    async () => {
      await query("SET LOCAL statement_timeout='5s'");
      const officer = staff.role === 'officer' ? staff.id : null;
      const offset = (a.page - 1) * 25;
      const entityId =
        a.id ||
        (context &&
        context.kind !== 'dashboard' &&
        ((a.operation === 'customer' && context.kind === 'customer') ||
          (['sale', 'schedule', 'history'].includes(a.operation) && context.kind === 'sale'))
          ? context.id
          : undefined);
      const pageContext = context?.kind === 'dashboard' ? context : undefined;
      const floor = a.floor_id ?? pageContext?.floor_id ?? null,
        type = a.type_id ?? pageContext?.type_id ?? null;
      const status = a.status ?? pageContext?.status ?? null;
      const term = a.query ?? pageContext?.q ?? '';
      const list = async (sql: string, args: unknown[]) => {
        const rows = (await query(sql, args)).rows;
        for (const r of rows)
          if (r.sale_id)
            r.source_id = source(
              e,
              `Sale #${r.sale_id} · ${r.shop_no || ''}`,
              `/sales/${r.sale_id}`,
            );
        return {
          items: rows,
          page: a.page,
          pageSize: 25,
          hasMore: rows.length === 25,
          scope: 'Only permitted records; a page is not an aggregate',
        };
      };
      e.retrievedAt = new Date().toISOString();
      if (a.operation === 'help')
        return {
          source_id: source(e, 'Application help', '/about'),
          help: 'Aero Group is an internal property sales and payment recovery app. Dashboard rows represent sales. All dashboard filters affect totals, visuals, alerts and the sales table. Whole-floor inventory occupancy is separate. Open Customers for profiles and Sales for schedules, receipts, follow-ups and reminders. Principal and fees are separate. Officers only access assigned sale finances. Only admins manage staff. Financial changes must be made through the existing permitted screens. SMS/WhatsApp are simulations. The assistant cannot change records or send messages. Business dates use Asia/Karachi.',
        };
      if (a.operation === 'dashboard') {
        const d = await dashboard(staff, {
          floor_id: floor ?? undefined,
          type_id: type ?? undefined,
          status: status ?? undefined,
          q: term,
        });
        const filters = new URLSearchParams();
        if (floor) filters.set('floor_id', String(floor));
        if (type) filters.set('type_id', String(type));
        if (status) filters.set('status', status);
        if (term) filters.set('q', term);
        const sid = source(e, 'Dashboard totals', filters.size ? '/?' + filters : '/');
        facts(e, d.totals, sid);
        return {
          source_id: sid,
          totals: d.totals,
          by_status: d.by_status,
          scope: { floor_id: floor, type_id: type, status, search: term },
        };
      }
      if (a.operation === 'alerts')
        return list(
          `SELECT a.kind,a.sale_id,a.shop_no,a.customer,a.amount::text,a.due_date,a.days_late,a.severity FROM app.v_alerts a JOIN app.sales s ON s.id=a.sale_id WHERE ($1::int IS NULL OR s.officer_id=$1) ORDER BY a.days_late DESC,a.due_date,a.sale_id,a.kind LIMIT 25 OFFSET $2`,
          [officer, offset],
        );
      if (a.operation === 'customers') {
        const rows = (
          await query(
            `SELECT c.id,c.name,t.name customer_type FROM app.customers c JOIN app.customer_types t ON t.id=c.type_id WHERE c.name ILIKE $1 ORDER BY c.name,c.id LIMIT 25 OFFSET $2`,
            ['%' + term + '%', offset],
          )
        ).rows;
        return {
          items: rows.map((r) => ({ ...r, source_id: source(e, r.name, `/customers/${r.id}`) })),
          page: a.page,
          pageSize: 25,
          hasMore: rows.length === 25,
        };
      }
      if (['customer', 'sale', 'schedule', 'history'].includes(a.operation) && !entityId)
        throw new HttpError(400, 'RECORD_REQUIRED', 'Select a specific customer or sale first.');
      if (a.operation === 'customer') {
        const c = (
          await query(
            'SELECT c.id,c.name,t.name customer_type FROM app.customers c JOIN app.customer_types t ON t.id=c.type_id WHERE c.id=$1',
            [entityId],
          )
        ).rows[0];
        if (!c) throw new HttpError(404, 'NOT_FOUND', 'Customer not found');
        const totals = (
          await query(
            `SELECT COALESCE(sum(due_this_month),0)::text due_this_month,COALESCE(sum(earlier_unpaid),0)::text earlier_unpaid,COALESCE(sum(month_unpaid),0)::text month_unpaid,count(*)::int sales,COALESCE(sum(balance),0)::text balance,COALESCE(sum(received),0)::text received,COALESCE(sum(overdue_amount),0)::text overdue_amount,COALESCE(sum(fee_due),0)::text fee_due FROM app.v_sale_status WHERE customer_id=$1 AND ($2::int IS NULL OR officer_id=$2)`,
            [entityId, officer],
          )
        ).rows[0];
        const sid = source(e, c.name, `/customers/${entityId}`);
        facts(e, totals, sid);
        const sales = await list(
          `SELECT ${saleColumns} FROM app.v_sale_status WHERE customer_id=$1 AND ($2::int IS NULL OR officer_id=$2) ORDER BY sale_id LIMIT 25 OFFSET $3`,
          [entityId, officer, offset],
        );
        return { customer: c, source_id: sid, totals, sales };
      }
      if (a.operation === 'sales')
        return list(
          `SELECT ${saleColumns} FROM app.v_sale_status WHERE ($1::int IS NULL OR officer_id=$1) AND ($2::int IS NULL OR floor_id=$2) AND ($3::int IS NULL OR type_id=$3) AND ($4::text IS NULL OR status=$4) AND (customer ILIKE $5 OR shop_no ILIKE $5) ORDER BY CASE status WHEN 'overdue' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,max_days_late DESC,sale_id LIMIT 25 OFFSET $6`,
          [officer, floor, type, status, '%' + term + '%', offset],
        );
      await assertAccess(staff, entityId!);
      const sid = source(e, `Sale #${entityId}`, `/sales/${entityId}`);
      if (a.operation === 'sale') {
        const row = (
          await query(`SELECT ${saleColumns} FROM app.v_sale_status WHERE sale_id=$1`, [entityId])
        ).rows[0];
        if (!row)
          return {
            source_id: sid,
            message: 'This sale is cancelled or no longer in the recovery list.',
          };
        facts(e, row, sid);
        return { ...row, source_id: sid };
      }
      if (a.operation === 'schedule')
        return {
          source_id: sid,
          ...(await list(
            'SELECT seq,kind,due_date,amount::text,paid_amount::text,unpaid::text,fee_due::text,status FROM app.v_installment_status WHERE sale_id=$1 ORDER BY seq LIMIT 25 OFFSET $2',
            [entityId, offset],
          )),
        };
      if (!a.kind)
        throw new HttpError(400, 'HISTORY_REQUIRED', 'Choose receipts, followups or reminders.');
      // Free-text notes/messages/reasons and cheque/contact fields are intentionally excluded.
      const columns = {
        receipts:
          'id,received_on,amount::text,mode,confirmation_status,purpose,cheque_status,is_reversed,unallocated::text',
        followups: 'id,channel,promise_date,promise_amount::text,promise_status,created_at',
        reminders: 'id,channel,reminder_date,status',
      }[a.kind];
      return {
        source_id: sid,
        ...(await list(
          `SELECT ${columns} FROM app.${a.kind} WHERE sale_id=$1 ORDER BY id DESC LIMIT 25 OFFSET $2`,
          [entityId, offset],
        )),
      };
    },
    true,
  );
}
