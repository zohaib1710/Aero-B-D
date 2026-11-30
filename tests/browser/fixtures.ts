import type { Page } from '@playwright/test';
const manager = {
  id: 2,
  name: 'Sara Manager',
  email: 'sara@example.test',
  role: 'manager',
  active: true,
};
const customer = {
  id: 1,
  name: 'Ahmed Traders',
  cnic: '42101-1000001-1',
  phone: '0300-1000001',
  whatsapp: '0300-1000001',
  email: 'accounts@example.test',
  address: 'Karachi, Pakistan',
  type_id: 1,
  customer_type: 'Individual',
  opt_out: false,
  created_by: 4,
  can_edit: true,
  created_at: '2026-08-01T00:00:00Z',
};
export const sales = [
  {
    sale_id: 1,
    customer_id: 1,
    customer: 'Ahmed Traders',
    customer_type: 'Individual',
    shop_id: 1,
    shop_no: 'B-01',
    floor: 'Basement',
    floor_id: 1,
    type_id: 1,
    officer_id: 4,
    officer: 'Imran',
    status: 'overdue',
    net_price: '4500000.00',
    received: '1450000.00',
    balance: '3050000.00',
    overdue_amount: '337500.00',
    pending_amount: '2712500.00',
    fee_due: '19125.00',
    next_due: '2026-10-01',
    max_days_late: 59,
    grace_days: 15,
    sold_on: '2026-08-01',
    completed_on: null,
    phone: '0300-1000001',
    opt_out: false,
  },
  {
    sale_id: 2,
    customer_id: 2,
    customer: 'Bilal Electronics',
    customer_type: 'Corporate',
    shop_id: 2,
    shop_no: 'G-02',
    floor: 'Ground',
    floor_id: 2,
    type_id: 2,
    officer_id: 5,
    officer: 'Farah',
    status: 'pending',
    net_price: '10500000.00',
    received: '1050000.00',
    balance: '9450000.00',
    overdue_amount: '0.00',
    pending_amount: '9450000.00',
    fee_due: '0.00',
    next_due: '2026-12-05',
    max_days_late: 0,
    grace_days: 30,
    sold_on: '2026-11-01',
    completed_on: null,
    phone: '0300-1000002',
    opt_out: false,
  },
  {
    sale_id: 3,
    customer_id: 3,
    customer: 'City Mobiles',
    customer_type: 'Investor',
    shop_id: 3,
    shop_no: '1-03',
    floor: '1st Floor',
    floor_id: 3,
    type_id: 3,
    officer_id: 4,
    officer: 'Imran',
    status: 'complete',
    net_price: '11200000.00',
    received: '11200000.00',
    balance: '0.00',
    overdue_amount: '0.00',
    pending_amount: '0.00',
    fee_due: '0.00',
    next_due: null,
    max_days_late: 0,
    grace_days: 7,
    sold_on: '2025-10-01',
    completed_on: '2026-11-25',
    phone: '0300-1000003',
    opt_out: false,
  },
];
const schedule = [
  {
    installment_id: 1,
    seq: 0,
    kind: 'booking',
    due_date: '2026-08-01',
    amount: '450000.00',
    paid_amount: '450000.00',
    unpaid: '0.00',
    status: 'complete',
    days_late: 0,
    fee_due: '0.00',
    fee_id: null,
  },
  {
    installment_id: 2,
    seq: 1,
    kind: 'installment',
    due_date: '2026-10-01',
    amount: '337500.00',
    paid_amount: '0.00',
    unpaid: '337500.00',
    status: 'overdue',
    days_late: 59,
    fee_due: '19125.00',
    fee_id: 1,
  },
  {
    installment_id: 3,
    seq: 2,
    kind: 'installment',
    due_date: '2026-12-01',
    amount: '337500.00',
    paid_amount: '0.00',
    unpaid: '337500.00',
    status: 'pending',
    days_late: 0,
    fee_due: '0.00',
    fee_id: null,
  },
];
const receipts = [
  {
    id: 1,
    sale_id: 1,
    customer: 'Ahmed Traders',
    shop_no: 'B-01',
    received_on: '2026-08-01',
    amount: '450000.00',
    mode: 'bank',
    cheque_no: null,
    cheque_status: 'na',
    is_reversed: false,
    reversal_reason: null,
    unallocated: '0.00',
  },
];
const followups = [
  {
    id: 1,
    sale_id: 1,
    officer: 'Imran',
    channel: 'call',
    outcome: 'Promised payment this week',
    note: 'Customer will visit the office.',
    promise_date: '2026-12-02',
    promise_amount: '337500.00',
    promise_status: 'open',
    created_at: '2026-11-28T08:00:00Z',
  },
];
const reminders = [
  {
    id: 1,
    sale_id: 1,
    channel: 'email',
    reminder_date: '2026-11-29',
    message:
      'Dear Ahmed Traders, your installment of PKR 337,500 for shop B-01 is overdue. Please contact our team.',
    status: 'queued',
    error: null,
    attempts: 0,
  },
  {
    id: 2,
    sale_id: 1,
    channel: 'whatsapp',
    reminder_date: '2026-11-29',
    message: 'Preview reminder for Ahmed Traders.',
    status: 'simulated',
    error: null,
    attempts: 0,
  },
];
export async function fixtures(
  page: Page,
  options: { officer?: boolean; error?: boolean; guest?: boolean } = {},
) {
  await page.clock.install({ time: new Date('2026-11-29T07:00:00Z') });
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname.replace('/api/v1', ''),
      method = route.request().method();
    const paged = (items: unknown[]) => ({
      items,
      total: items.length,
      page: Number(url.searchParams.get('page') || 1),
      pageSize: 25,
    });
    let data: unknown;
    if (path === '/branding')
      data = {
        app_name: 'Aero Group',
        organization: 'Aero Group of Companies',
        description:
          'Karachi-based property developer with commercial, retail, and residential projects',
        website: 'https://aerogroupintl.com/',
        email: 'info@aerogroupintl.com',
        phone: '+92 21 36820082',
        mobile: '+92 333 0323318',
        address: 'D-99, Block-5, Federal B Area, Near Tahir Villas Chowrangi, Karachi, Pakistan',
        currency: 'PKR',
        timezone: 'Asia/Karachi',
        logo: '/brand/logo.png',
      };
    else if (path === '/auth/me' && options.guest)
      return route.fulfill({
        status: 401,
        json: { error: { code: 'LOGIN_REQUIRED', message: 'Please sign in' } },
      });
    else if (path === '/auth/login') data = { user: manager };
    else if (path === '/auth/me')
      data = {
        user: options.officer ? { ...manager, id: 4, name: 'Imran', role: 'officer' } : manager,
      };
    else if (path === '/auth/csrf') data = { token: 'test-csrf' };
    else if (path === '/lookups')
      data = {
        floors: [
          { id: 1, code: 'B', name: 'Basement', sort_order: 0 },
          { id: 2, code: 'G', name: 'Ground', sort_order: 1 },
          { id: 3, code: '1', name: '1st Floor', sort_order: 2 },
        ],
        types: [
          {
            id: 1,
            name: 'Individual',
            description: 'Uses default rules',
            grace_days: null,
            late_fee_pct_month: null,
          },
          {
            id: 2,
            name: 'Corporate',
            description: 'Companies',
            grace_days: 30,
            late_fee_pct_month: null,
          },
          {
            id: 3,
            name: 'Investor',
            description: 'Investors',
            grace_days: 7,
            late_fee_pct_month: '3',
          },
        ],
        officers: [
          { id: 4, name: 'Imran' },
          { id: 5, name: 'Farah' },
        ],
      };
    else if (
      path === '/recovery/insights' ||
      path === '/recovery/dashboard' ||
      path === '/recovery/alerts' ||
      (path === '/sales' && method === 'GET')
    ) {
      if (options.error && path === '/recovery/dashboard')
        return route.fulfill({
          status: 503,
          json: {
            error: {
              code: 'DATABASE_UNAVAILABLE',
              message: 'The database is temporarily unavailable',
              requestId: 'test-reference',
            },
          },
        });
      const items = sales.filter((sale) => {
        if (options.officer && sale.officer_id !== 4) return false;
        for (const key of ['status', 'floor_id', 'type_id', 'customer_id', 'officer_id']) {
          const value = url.searchParams.get(key);
          if (key === 'officer_id' && options.officer) continue;
          if (value && String(sale[key as keyof typeof sale]) !== value) return false;
        }
        const term = (url.searchParams.get('q') || '').toLowerCase();
        return (
          !term ||
          [sale.customer, sale.shop_no, sale.phone].some((value) =>
            value?.toLowerCase().includes(term),
          )
        );
      });
      const sum = (field: keyof (typeof sales)[number]) =>
        items.reduce((total, sale) => total + Number(sale[field]), 0).toFixed(2);
      if (path === '/sales') {
        const sorted = [...items];
        const sort = url.searchParams.get('sort');
        if (sort)
          sorted.sort((a, b) => {
            const field = sort as keyof typeof a;
            const order =
              sort === 'balance' || sort === 'net_price'
                ? Number(a[field]) - Number(b[field])
                : String(a[field] ?? '').localeCompare(String(b[field] ?? ''));
            return (
              (url.searchParams.get('direction') === 'desc' ? -order : order) ||
              a.sale_id - b.sale_id
            );
          });
        const pageNumber = Number(url.searchParams.get('page') || 1),
          pageSize = Number(url.searchParams.get('pageSize') || 25);
        data = {
          items: sorted.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
          total: items.length,
          page: pageNumber,
          pageSize,
        };
      } else if (path === '/recovery/dashboard') {
        const group = (key: 'floor' | 'type') =>
          Object.values(
            items.reduce<
              Record<
                string,
                {
                  floor?: string;
                  type?: string;
                  floor_id?: number;
                  type_id?: number;
                  overdue: number;
                  pending: number;
                  complete: number;
                }
              >
            >((groups, sale) => {
              const id = key === 'floor' ? sale.floor_id : sale.type_id;
              groups[id] ??= {
                [key]: key === 'floor' ? sale.floor : sale.customer_type,
                [key + '_id']: id,
                overdue: 0,
                pending: 0,
                complete: 0,
              };
              groups[id][sale.status as 'overdue' | 'pending' | 'complete']++;
              return groups;
            }, {}),
          );
        data = {
          totals: {
            sales: items.length,
            sale_value: sum('net_price'),
            received: sum('received'),
            balance: sum('balance'),
            overdue_amount: sum('overdue_amount'),
            pending_amount: sum('pending_amount'),
            late_fees: sum('fee_due'),
          },
          by_status: Object.fromEntries(
            ['overdue', 'pending', 'complete'].map((kind) => [
              kind,
              {
                count: items.filter((sale) => sale.status === kind).length,
                amount: items
                  .filter((sale) => sale.status === kind)
                  .reduce(
                    (total, sale) =>
                      total +
                      Number(
                        kind === 'complete'
                          ? sale.net_price
                          : kind === 'overdue'
                            ? sale.overdue_amount
                            : sale.pending_amount,
                      ),
                    0,
                  )
                  .toFixed(2),
              },
            ]),
          ),
          by_floor: group('floor'),
          by_type: group('type'),
        };
      } else if (path === '/recovery/insights') {
        const selected = new Set(items.map((sale) => sale.sale_id));
        const monthly: Record<number, number[]> = {
          1: [0, 450000, 1000000, 0, 0, 0],
          2: [0, 0, 0, 0, 0, 1050000],
          3: [0, 0, 0, 3000000, 4000000, 4200000],
        };
        data = {
          as_of: '2026-11-29',
          ageing: ['1–30 days', '31–60 days', '61–90 days', '91+ days'].map((label, index) => ({
            label,
            amount: selected.has(1) && index === 1 ? '337500.00' : '0.00',
            installments: selected.has(1) && index === 1 ? 1 : 0,
          })),
          collections: [
            '2026-06-01',
            '2026-07-01',
            '2026-08-01',
            '2026-09-01',
            '2026-10-01',
            '2026-11-01',
          ].map((month, index) => ({
            month,
            amount: items
              .reduce((total, sale) => total + monthly[sale.sale_id][index], 0)
              .toFixed(2),
          })),
          upcoming: [
            '2026-11-29',
            '2026-12-06',
            '2026-12-13',
            '2026-12-20',
            '2026-12-27',
            '2027-01-03',
            '2027-01-10',
            '2027-01-17',
          ].map((starts_on, index) => {
            const amount =
              selected.has(2) && (index === 0 || index === 4)
                ? 787500
                : selected.has(1) && (index === 2 || index === 6)
                  ? 337500
                  : 0;
            return {
              starts_on,
              ends_on: new Date(new Date(starts_on + 'T00:00:00Z').valueOf() + 6 * 86400000)
                .toISOString()
                .slice(0, 10),
              amount: amount.toFixed(2),
              installments: amount ? 1 : 0,
            };
          }),
        };
      } else {
        data = Object.fromEntries(
          ['overdue', 'pending', 'complete'].map((kind) => {
            const matching = items.filter((sale) => sale.status === kind);
            return [
              kind,
              {
                total: matching.length,
                items: matching.map((sale) => ({
                  sale_id: sale.sale_id,
                  customer: sale.customer,
                  shop_no: sale.shop_no,
                  due_date: sale.next_due || sale.completed_on,
                  severity: kind === 'overdue' ? 'medium' : 'low',
                  message:
                    kind === 'overdue'
                      ? `${sale.customer} (${sale.shop_no}): PKR 337,500 overdue by 59 days`
                      : kind === 'pending'
                        ? `${sale.customer} (${sale.shop_no}): PKR 787,500 due soon`
                        : `${sale.customer} (${sale.shop_no}): principal paid`,
                })),
              },
            ];
          }),
        );
      }
    } else if (path === '/sales/preview')
      data = {
        list_price: '4500000.00',
        net_price: '4500000.00',
        min_booking: '450000.00',
        booking_amount: '450000.00',
        needs_approval: false,
        max_discount_no_approval: 5,
        schedule,
      };
    else if (/^\/sales\/\d+$/.test(path) && method === 'GET')
      data = {
        sale: sales.find((s) => s.sale_id === Number(path.split('/')[2])) || sales[0],
        schedule,
        receipts: paged(receipts),
        followups: paged(followups),
        reminders: paged(reminders),
      };
    else if (/\/(customers|sales)\/\d+\/(receipts|followups|reminders)$/.test(path)) {
      const kind = path.split('/').pop();
      data = paged(kind === 'receipts' ? receipts : kind === 'followups' ? followups : reminders);
    } else if (path === '/customers' && method === 'GET') data = paged([customer]);
    else if (/^\/customers\/\d+$/.test(path) && method === 'GET')
      data = {
        customer,
        summary: {
          sales: 1,
          balance: '3050000.00',
          received: '1450000.00',
          overdue_amount: '337500.00',
          fee_due: '19125.00',
        },
      };
    else if (path === '/shops')
      data = paged([
        {
          id: 1,
          shop_no: 'B-01',
          floor_id: 1,
          floor: 'Basement',
          list_price: '4500000.00',
          area_sqft: '300.00',
          rate_per_sqft: '15000.00',
          status: 'available',
        },
      ]);
    else if (path === '/receipts/preview')
      data = {
        lines: [
          {
            kind: 'late fee',
            label: 'Late fee on installment 1',
            due: '19125.00',
            applied: '19125.00',
          },
          { kind: 'installment', label: 'Installment 1', due: '337500.00', applied: '80875.00' },
        ],
        applied: '100000.00',
        advance: '0.00',
      };
    else if (path === '/receipts' && method === 'GET') data = paged(receipts);
    else if (path === '/sales' && method === 'POST') data = { sale_id: 1 };
    else if (path === '/operations') data = { jobs: [], emailEnabled: false, jobsEnabled: false };
    else if (/^\/sales\/\d+\/reminder-preview$/.test(path))
      data = {
        message: 'Dear Ahmed Traders, PKR 337,500 is due for shop B-01 on 01 Oct 2026.',
        email: customer.email,
        phone: customer.phone,
        whatsapp: customer.whatsapp,
        opt_out: false,
      };
    else if (path === '/reminders') data = paged(reminders);
    else if (method === 'POST' || method === 'PATCH' || method === 'PUT')
      data = { ok: true, sale_status: { status: 'pending' } };
    else data = [];
    await route.fulfill({ json: data });
  });
}
