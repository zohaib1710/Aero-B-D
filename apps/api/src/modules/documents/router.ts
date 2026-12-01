import { Router } from 'express';
import { z } from 'zod';
import {
  business,
  id,
  pagination,
  saleFilterSchema,
  type Page,
  type Staff,
  paymentLabel,
} from '@aero-group/contracts';
import { handler, HttpError } from '../../http.js';
import { query, transaction } from '../../db.js';
import { saleList, assertAccess } from '../sales/repository.js';
import {
  listCustomers,
  findCustomer,
  profileSummary,
  profileHistory,
} from '../customers/repository.js';
import { list as paymentList } from '../payments/service.js';
import { dashboard } from '../recovery/dashboard.js';
import { saleScope } from '../sales/scope.js';
import { renderReport, type Report } from './render.js';
import { currentSchedule } from '../sales/schedule.js';
import { pdfMoney, pdfDate } from './receipt.js';
const router = Router();
const kinds = [
  'receipt',
  'sale-receipts',
  'schedule',
  'customer-schedule',
  'customer',
  'customers',
  'sales',
  'payments',
  'dashboard',
  'inventory',
  'followups',
  'reminders',
] as const;
type Kind = (typeof kinds)[number];
async function all<T>(fetch: (page: number) => Promise<Page<T>>) {
  const rows: T[] = [];
  let page = 1;
  while (true) {
    const data = await fetch(page++);
    rows.push(...data.items);
    if (rows.length >= data.total || !data.items.length) break;
  }
  return rows;
}
const col = (key: string, label: string, money = false) => ({ key, label, money });
export async function reportData(
  staff: Staff,
  kind: Kind,
  input: Record<string, unknown>,
): Promise<Report> {
  const page = pagination.parse({ ...input, page: 1, pageSize: 100 }),
    filters = saleFilterSchema.parse(
      ['sales', 'dashboard', 'followups', 'reminders'].includes(kind)
        ? input
        : { ...input, status: undefined },
    );
  const scope =
    Object.entries(input)
      .filter(([k]) => !['download', 'page', 'pageSize'].includes(k))
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ') || 'All permitted matching records';
  const report: Report = { title: '', scope, columns: [], rows: [] };
  if (kind === 'sale-receipts') {
    const sale = id.parse(input.sale_id);
    await assertAccess(staff, sale);
    report.title = 'Sale receipt history';
    report.identity = `Sale #${sale}`;
    report.columns = [
      col('id', 'Receipt'),
      col('received_on', 'Date'),
      col('amount', 'Amount', true),
      col('mode', 'Method'),
      col('confirmation_status', 'Confirmation'),
      col('is_reversed', 'Reversed'),
      col('unallocated', 'Advance', true),
    ];
    report.rows = (
      await query(
        'SELECT id,received_on,amount,mode,confirmation_status,is_reversed,unallocated FROM receipts WHERE sale_id=$1 ORDER BY received_on DESC,id DESC',
        [sale],
      )
    ).rows;
    return report;
  }
  if (kind === 'receipt') {
    const record = id.parse(input.receipt_id);
    const r = (
      await query(
        `SELECT r.*,c.name customer,sh.shop_no,f.name floor,entered.name entered_by,confirmed.name confirmation_actor,
      COALESCE((SELECT sum(a.amount) FROM receipt_allocations a WHERE a.receipt_id=r.id AND a.installment_id IS NOT NULL),0)::text principal,
      COALESCE((SELECT sum(a.amount) FROM receipt_allocations a WHERE a.receipt_id=r.id AND a.fee_id IS NOT NULL),0)::text fees
      FROM receipts r JOIN sales s ON s.id=r.sale_id JOIN customers c ON c.id=s.customer_id JOIN shops sh ON sh.id=s.shop_id
      JOIN floors f ON f.id=sh.floor_id LEFT JOIN users entered ON entered.id=r.created_by LEFT JOIN users confirmed ON confirmed.id=r.confirmed_by WHERE r.id=$1`,
        [record],
      )
    ).rows[0];
    if (!r) throw new HttpError(404, 'NOT_FOUND', 'Receipt not found');
    await assertAccess(staff, r.sale_id);
    const status =
      r.cheque_status === 'bounced'
        ? 'BOUNCED'
        : r.is_reversed
          ? 'REVERSED'
          : r.confirmation_status === 'pending'
            ? 'PENDING CONFIRMATION'
            : r.confirmation_status.toUpperCase();
    report.title =
      status === 'CONFIRMED'
        ? 'Payment receipt'
        : status === 'PENDING CONFIRMATION'
          ? 'Pending confirmation acknowledgment'
          : 'Payment acknowledgment';
    report.company = Object.keys(r.business_snapshot || {}).length
      ? r.business_snapshot
      : undefined;
    report.receipt = {
      id: r.id,
      sale_id: r.sale_id,
      customer: r.customer,
      shop_no: r.shop_no,
      floor: r.floor,
      amount: r.amount,
      received_on: r.received_on,
      mode: r.mode,
      reference: r.cheque_no,
      purpose: r.purpose,
      status,
      principal: r.principal,
      fees: r.fees,
      advance: r.unallocated,
      entered_by: r.entered_by,
      confirmed_by: r.confirmation_actor,
      confirmed_at: r.confirmed_at,
      legacy_company: !report.company,
    };
    return report;
  }
  if (kind === 'schedule' || kind === 'customer-schedule') {
    const sale = input.sale_id === undefined ? undefined : id.parse(input.sale_id);
    if (kind === 'schedule' && !sale) throw new HttpError(400, 'SALE_REQUIRED', 'Choose a sale');
    if (input.version !== undefined) {
      if (kind !== 'schedule')
        throw new HttpError(400, 'INVALID_VERSION', 'Historical versions are selected per sale');
      await assertAccess(staff, sale!);
      const version = id.parse(input.version);
      const v = (
        await query('SELECT * FROM sale_versions WHERE sale_id=$1 AND version=$2', [sale, version])
      ).rows[0];
      if (!v) throw new HttpError(404, 'NOT_FOUND', 'Schedule version not found');
      const identity = (
        await query(
          'SELECT c.name customer,sh.shop_no FROM sales s JOIN customers c ON c.id=s.customer_id JOIN shops sh ON sh.id=s.shop_id WHERE s.id=$1',
          [sale],
        )
      ).rows[0];
      report.title = `Historical schedule - version ${version}`;
      report.identity = `Sale #${sale} - Shop ${identity.shop_no} - ${identity.customer}`;
      report.company = v.business;
      report.columns = [
        col('payment', 'Payment'),
        col('due_date', 'Due date'),
        col('amount', 'Scheduled principal', true),
        col('paid_amount', 'Paid at version issue', true),
      ];
      report.rows = v.schedule
        .filter((r: Record<string, unknown>) => !r.retired || Number(r.amount) > 0)
        .map((r: Record<string, unknown>) => ({
          ...r,
          payment: paymentLabel(r as unknown as { kind: string; seq: number; retired?: boolean }),
          due_date: pdfDate(r.due_date),
        }));
      report.summary = [
        `Net price: ${pdfMoney(v.price.net_price)} - Discount: ${v.price.discount_pct}%`,
        `Snapshot recorded ${pdfDate(v.created_at, true)} (Pakistan time)`,
      ];
      report.notes = [
        'Historical snapshot: payment figures reflect this version when recorded, not the current payment position. Schedule amounts exclude late fees.',
      ];
      return report;
    }
    const customer =
      kind === 'customer-schedule'
        ? id.parse(input.customer_id)
        : (await assertAccess(staff, sale!)).customer_id;
    const data = await currentSchedule(staff, customer, sale);
    const selected = data.sales.find((s) => s.sale_id === sale);
    report.title =
      kind === 'customer-schedule' && !sale ? 'Customer payment schedules' : 'Payment schedule';
    report.identity =
      `Customer #${customer} - ${data.customer.name}` +
      (selected
        ? ` - Sale #${sale} - Shop ${selected.shop_no} - Version ${selected.revision}`
        : '');
    report.scope =
      'Current payment position; permitted active/completed sales. Cancelled sales excluded.';
    report.landscape = kind === 'customer-schedule' && !sale;
    report.columns = [
      ...(report.landscape ? [col('shop', 'Shop / sale')] : []),
      col('payment', 'Payment'),
      col('due_date', 'Due date'),
      col('amount', 'Scheduled principal', true),
      col('paid_amount', 'Confirmed principal paid', true),
      col('unpaid', 'Principal remaining', true),
      col('status', 'Status'),
      col('fee_due', 'Outstanding fees', true),
    ];
    report.rows = data.items.map((r) => ({
      ...r,
      shop: `${r.shop_no} / #${r.sale_id} / v${r.revision}`,
      payment: paymentLabel(r),
      due_date: pdfDate(r.due_date),
    }));
    report.summary = [
      `Principal scheduled: ${pdfMoney(data.totals.scheduled)} - Principal paid: ${pdfMoney(data.totals.paid)}`,
      `Principal remaining: ${pdfMoney(data.totals.remaining)} - Outstanding fees: ${pdfMoney(data.totals.fees)}`,
      ...data.sales
        .filter((s) => sale && s.sale_id === sale)
        .map(
          (s) =>
            `Shop ${s.shop_no} - ${s.floor} - Sale #${s.sale_id} - Schedule version ${s.revision}`,
        ),
    ];
    if (!sale)
      report.summary.push(
        `${data.sales.length} permitted sale schedules. Schedule versions are shown beside each shop.`,
      );
    report.notes = [
      'Paid amounts include confirmed principal only. Fees and unallocated advances are separate. Extra principal payments are labelled separately; retained paid history remains part of reconciliation.',
    ];
    return report;
  }
  if (kind === 'customer') {
    const customer = id.parse(input.customer_id),
      c = await findCustomer(customer);
    if (!c) throw new HttpError(404, 'NOT_FOUND', 'Customer not found');
    const officer = staff.role === 'officer' ? staff.id : null;
    const summary = await profileSummary(customer, officer);
    report.title = 'Customer statement / profile';
    report.identity = `Customer #${customer} · ${c.name}`;
    report.columns = [col('field', 'Detail'), col('value', 'Value')];
    report.rows = [
      ...['name', 'cnic', 'phone', 'email', 'address', 'customer_type'].map((field) => ({
        field,
        value: c[field as keyof typeof c],
      })),
      ...Object.entries(summary).map(([field, value]) => ({ field, value })),
    ];
    const receipts = await all((p) =>
      profileHistory(customer, officer, 'receipts', { ...page, page: p }),
    );
    const sales = await all((p) =>
      saleList({ ...page, page: p, q: '' }, { customer_id: customer }, staff),
    );
    report.rows.push(
      ...sales.map((s) => ({
        field: `Shop ${s.shop_no} · Sale #${s.sale_id} · ${s.status}`,
        value: `Net PKR ${s.net_price} · Principal received PKR ${s.received} · Principal balance PKR ${s.balance} · Fees PKR ${s.fee_due}`,
      })),
    );
    report.rows.push(
      ...receipts.map((r) => ({
        field: `Receipt #${r.id} · ${r.received_on} · ${r.shop_no}`,
        value: `PKR ${r.amount} · ${r.mode} · ${r.is_reversed ? 'reversed' : r.confirmation_status}`,
      })),
    );
    report.notes = [
      'Totals cover permitted active/completed sales. Receipt history may include cancelled sales. Pending, rejected, and reversed entries are not principal recovered.',
    ];
    return report;
  }
  if (kind === 'customers') {
    report.title = 'Customer directory';
    report.columns = [
      col('name', 'Customer'),
      col('customer_type', 'Type'),
      col('phone', 'Phone'),
      col('email', 'Email'),
    ];
    report.rows = (await all((p) => listCustomers({ ...page, page: p }))).map((r) => ({ ...r }));
  }
  if (kind === 'sales') {
    report.title = 'Sales register';
    report.landscape = true;
    report.columns = [
      col('customer', 'Customer'),
      col('shop_no', 'Shop'),
      col('floor', 'Floor'),
      col('status', 'Status'),
      col('net_price', 'Net price', true),
      col('received', 'Principal received', true),
      col('balance', 'Principal balance', true),
      col('fee_due', 'Fees', true),
    ];
    report.rows = (await all((p) => saleList({ ...page, page: p }, filters, staff))).map((r) => ({
      ...r,
    }));
  }
  if (kind === 'payments') {
    if (!['admin', 'manager', 'accounts'].includes(staff.role))
      throw new HttpError(403, 'FORBIDDEN', 'Payment register requires payment permissions');
    const status = z.enum(['pending', 'confirmed', 'rejected']).optional().parse(input.status);
    report.title = 'Payment register';
    report.landscape = true;
    report.columns = [
      col('id', 'Receipt'),
      col('received_on', 'Date'),
      col('customer', 'Customer'),
      col('shop_no', 'Shop'),
      col('amount', 'Amount', true),
      col('mode', 'Method'),
      col('display_status', 'Status'),
    ];
    report.rows = (await all((p) => paymentList({ ...page, page: p }, status))).map((r) => ({
      ...r,
      display_status: r.is_reversed ? 'reversed' : r.confirmation_status,
    }));
  }
  if (kind === 'dashboard') {
    const d = await dashboard(staff, filters);
    report.title = 'Recovery dashboard';
    report.columns = [col('metric', 'Metric'), col('value', 'Value')];
    report.rows = Object.entries(d.totals).map(([metric, value]) => ({ metric, value }));
    report.rows.push(
      ...d.by_floor.map((r) => ({
        metric: r.floor,
        value: `Overdue: ${r.overdue} · Pending: ${r.pending} · Complete: ${r.complete}`,
      })),
      ...d.by_type.map((r) => ({
        metric: r.type,
        value: `Overdue: ${r.overdue} · Pending: ${r.pending} · Complete: ${r.complete}`,
      })),
    );
    report.notes = [
      'Property-payment totals exclude fees and unallocated advances. All figures reflect the selected permitted sales.',
    ];
  }
  if (kind === 'inventory') {
    report.title = 'Floor stock and shop inventory';
    report.landscape = true;
    report.columns = [
      col('shop_no', 'Shop'),
      col('floor', 'Floor'),
      col('area_sqft', 'Area (sq ft)'),
      col('rate_per_sqft', 'Current rate', true),
      col('status', 'Inventory status'),
    ];
    const status = z.enum(['available', 'booked', 'sold']).optional().parse(input.status);
    report.rows = (
      await query(
        'SELECT sh.shop_no,f.name floor,sh.area_sqft,sh.rate_per_sqft,sh.status FROM shops sh JOIN floors f ON f.id=sh.floor_id WHERE ($1::int IS NULL OR floor_id=$1) AND sh.shop_no ILIKE $2 AND ($3::text IS NULL OR sh.status=$3) ORDER BY f.sort_order,sh.shop_no,sh.id',
        [filters.floor_id || null, `%${page.q}%`, status || null],
      )
    ).rows;
    const floors = (
      await query('SELECT * FROM v_floor_sales WHERE ($1::int IS NULL OR floor_id=$1)', [
        filters.floor_id || null,
      ])
    ).rows;
    report.notes = floors.map(
      (f) =>
        `${f.floor}: ${f.sold}/${f.total} sold (${f.percentage_sold}%). Booked ${f.booked}, fully paid ${f.fully_paid}, available ${f.available}.`,
    );
  }
  if (kind === 'followups' || kind === 'reminders') {
    const sale = input.sale_id === undefined ? undefined : id.parse(input.sale_id);
    if (sale) await assertAccess(staff, sale);
    const { where, args } = saleScope(staff, filters);
    report.title = kind === 'followups' ? 'Recovery follow-ups' : 'Reminder history';
    report.landscape = true;
    report.columns =
      kind === 'followups'
        ? [
            col('shop_no', 'Shop'),
            col('created_at', 'Logged'),
            col('channel', 'Channel'),
            col('outcome', 'Outcome'),
            col('note', 'Note'),
            col('promise_status', 'Promise'),
          ]
        : [
            col('shop_no', 'Shop'),
            col('reminder_date', 'Date'),
            col('channel', 'Channel'),
            col('status', 'Status'),
            col('message', 'Message'),
          ];
    const status = z.string().max(30).optional().parse(input.delivery_status);
    const permitted = `($4::int IS NULL OR s.officer_id=$4) AND ($2::int IS NULL OR sh.floor_id=$2) AND ($3::int IS NULL OR c.type_id=$3) AND ($6::int IS NULL OR s.customer_id=$6) AND ($5::text IS NULL OR c.name ILIKE $5 OR sh.shop_no ILIKE $5 OR c.phone ILIKE $5) AND ($1::text IS NULL OR s.id IN(SELECT sale_id FROM v_sale_status WHERE status=$1))`;
    report.rows = (
      await query(
        `SELECT h.*,sh.shop_no FROM ${kind} h JOIN sales s ON s.id=h.sale_id JOIN shops sh ON sh.id=s.shop_id JOIN customers c ON c.id=s.customer_id WHERE ${permitted} AND ($7::int IS NULL OR s.id=$7) AND ($8::text IS NULL OR ${kind === 'reminders' ? 'h.status' : 'h.promise_status'}=$8) ORDER BY h.id DESC`,
        [...args, sale || null, status || null],
      )
    ).rows;
  }
  return report;
}
router.get(
  '/documents/:kind',
  handler(async (req, res) => {
    const kind = z.enum(kinds).parse(req.params.kind);
    const report = await transaction(
      req.staff.id,
      () => reportData(req.staff, kind, req.query),
      true,
    );
    if (!report.company)
      report.company = await transaction(
        req.staff.id,
        async () => ({
          ...business,
          ...(await query('SELECT * FROM business_profile WHERE id')).rows[0],
        }),
        true,
      );
    const doc = renderReport(report);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${req.query.download === 'true' ? 'attachment' : 'inline'}; filename="aero-group-${kind}${report.receipt ? `-${report.receipt.id}` : ''}.pdf"`,
    );
    doc.on('error', () => res.destroy());
    res.on('close', () => doc.destroy());
    doc.pipe(res);
    doc.end();
  }),
);
export default router;
