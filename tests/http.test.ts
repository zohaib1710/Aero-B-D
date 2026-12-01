import { beforeAll, afterAll, it, expect, vi } from 'vitest';
import type { Server } from 'node:http';
import type { PGlite } from '@electric-sql/pglite';
import { createDatabase } from './database';
const state = vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.SUPABASE_URL = 'https://test-project.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'test-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  process.env.ENABLE_EMAIL = 'false';
  process.env.ENABLE_JOBS = 'false';
  return { db: undefined as PGlite | undefined };
});
vi.mock('../apps/api/src/db.js', () => ({
  pool: {},
  financialLock: async () => {},
  query: async (sql: string, params: unknown[] = []) => {
    if (!state.db) throw Error('Disposable DB unavailable');
    const r = await state.db.query(sql, params);
    return { ...r, rowCount: r.affectedRows ?? r.rows.length };
  },
  transaction: async (actor: unknown, fn: () => Promise<unknown>) => {
    await state.db!.exec('BEGIN');
    try {
      await state.db!.query("SELECT set_config('app.actor_id',$1,true)", [
        actor ? String(actor) : '',
      ]);
      const result = await fn();
      await state.db!.exec('COMMIT');
      return result;
    } catch (e) {
      await state.db!.exec('ROLLBACK');
      throw e;
    }
  },
}));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getUser: async (token: string) => ({
        data: {
          user: {
            id:
              token === 'admin-token'
                ? '00000000-0000-4000-8000-000000000001'
                : token === 'officer-token'
                  ? '00000000-0000-4000-8000-000000000004'
                  : '00000000-0000-4000-8000-000000000003',
          },
        },
        error: null,
      }),
      admin: {
        inviteUserByEmail: async () => ({
          data: { user: { id: '00000000-0000-4000-8000-000000000900' } },
          error: null,
        }),
        deleteUser: async () => ({ error: null }),
      },
    },
  }),
}));
let server: Server, base: string, csrfCookie: string, token: string;
beforeAll(async () => {
  state.db = await createDatabase();
  await state.db.exec(
    "INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000900');UPDATE users SET auth_user_id='00000000-0000-4000-8000-000000000001' WHERE id=1;",
  );
  await state.db.exec(
    "INSERT INTO auth.users(id) VALUES('00000000-0000-4000-8000-000000000004'),('00000000-0000-4000-8000-000000000003');UPDATE users SET auth_user_id='00000000-0000-4000-8000-000000000004' WHERE id=4;UPDATE users SET auth_user_id='00000000-0000-4000-8000-000000000003' WHERE id=3;INSERT INTO customers(name,type_id,created_by) VALUES('Other officer customer',1,5),('Own customer',1,4);SELECT fn_create_sale(1,1,5,0,false,450000,12,current_date+5,1);SELECT fn_create_sale(2,2,4,0,false,1050000,12,current_date+5,1);",
  );
  const { app } = await import('../apps/api/src/app');
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  const r = await fetch(base + '/api/v1/auth/csrf');
  token = (await r.json()).token;
  csrfCookie = r.headers.get('set-cookie')!.split(';')[0];
});
afterAll(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await state.db?.close();
});
const call = (path: string, method = 'GET', body?: unknown, who = 'officer', key?: string) =>
  fetch(base + '/api/v1' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Cookie: `aero_access=${who}-token; ${csrfCookie}`,
      'X-CSRF-Token': token,
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
it('requires login and blocks cross-origin writes', async () => {
  expect((await fetch(base + '/api/v1/customers')).status).toBe(401);
  const r = await fetch(base + '/api/v1/customers', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `aero_access=officer-token; ${csrfCookie}`,
      'X-CSRF-Token': token,
      Origin: 'https://attacker.test',
    },
    body: JSON.stringify({ name: 'Attack', type_id: 1 }),
  });
  expect(r.status).toBe(403);
});
it('keeps the directory shared and excludes other officers from profile totals and histories', async () => {
  const list = await (await call('/customers')).json();
  expect(list.total).toBe(2);
  const profile = await (await call('/customers/1')).json();
  expect(profile.customer.can_edit).toBe(false);
  expect(profile.summary.sales).toBe(0);
  expect(profile.summary.balance).toBe('0');
  const history = await (await call('/customers/1/receipts')).json();
  expect(history.total).toBe(0);
  expect((await call('/sales/1')).status).toBe(403);
  expect((await call('/sales/1/reminder-preview')).status).toBe(403);
  expect((await call('/sales/2/reminder-preview')).status).toBe(200);
  expect((await call('/customers/1', 'PATCH', { name: 'Not allowed' })).status).toBe(403);
  expect((await call('/customers/2', 'PATCH', { name: 'Updated own customer' })).status).toBe(200);
});
it('blocks officer cash receipt recording and staff administration', async () => {
  expect((await call('/receipts', 'POST', { sale_id: 2, amount: '1', mode: 'cash' })).status).toBe(
    403,
  );
  expect((await call('/staff')).status).toBe(403);
  expect((await call('/staff/invite', 'POST', {}, 'accounts')).status).toBe(403);
});
it('rejects deactivated staff on existing sessions and forged password reset cookies', async () => {
  await state.db!.exec('UPDATE users SET active=false WHERE id=4');
  try {
    expect((await call('/customers')).status).toBe(403);
  } finally {
    await state.db!.exec('UPDATE users SET active=true WHERE id=4');
  }
  const response = await fetch(base + '/api/v1/auth/reset-password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `aero_access=officer-token; ${csrfCookie}; aero_password_flow=00000000-0000-4000-8000-000000000004:9999999999999`,
      'X-CSRF-Token': token,
    },
    body: JSON.stringify({ password: 'unapproved-new-password' }),
  });
  expect(response.status).toBe(403);
  expect((await response.json()).error.code).toBe('RESET_LINK_REQUIRED');
});
it('returns decimal amounts and validates page bounds', async () => {
  const r = await call('/sales');
  const data = await r.json();
  expect(data.total).toBe(1);
  expect(typeof data.items[0].balance).toBe('string');
  expect((await call('/sales?page=-1')).status).toBe(400);
});
it('links a migrated staff invitation by numeric ID despite email casing and preserves its role', async () => {
  const original = (
    await state.db!.query<{ id: number; email: string; name: string; role: string }>(
      'SELECT id,email,name,role FROM users WHERE id=5',
    )
  ).rows[0];
  const r = await call(
    '/staff/invite',
    'POST',
    { name: 'Unrequested replacement', email: original.email.toUpperCase(), role: 'admin' },
    'admin',
  );
  expect(r.status).toBe(201);
  const user = await r.json();
  expect(user.id).toBe(original.id);
  expect(user.name).toBe(original.name);
  expect(user.role).toBe(original.role);
  expect(
    (await state.db!.query<{ n: number }>('SELECT count(*)::int n FROM users')).rows[0].n,
  ).toBe(5);
  expect(
    (await call('/staff/1', 'PATCH', { role: 'officer', active: false }, 'admin')).status,
  ).toBe(400);
});
it('does not run jobs or dispatch without the deployment switches', async () => {
  expect((await call('/jobs/nightly', 'POST', {}, 'accounts')).status).toBe(403);
  expect(
    (
      await fetch(base + '/api/v1/internal/nightly', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).status,
  ).toBe(401);
});
it('records an unchanged payment retry only once and rejects a changed request key', async () => {
  const key = '10000000-0000-4000-8000-000000000001';
  const preview = await (
    await call('/receipts/preview', 'POST', { sale_id: 2, amount: '100000.00' }, 'accounts')
  ).json();
  const post = (amount: string) =>
    fetch(base + '/api/v1/receipts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `aero_access=accounts-token; ${csrfCookie}`,
        'X-CSRF-Token': token,
        'Idempotency-Key': key,
      },
      body: JSON.stringify({
        sale_id: 2,
        amount,
        mode: 'bank',
        expected_version: preview.expected_version,
        preview_token: preview.preview_token,
      }),
    });
  const first = await post('100000.00');
  expect(first.status).toBe(201);
  const saved = await first.json();
  const retry = await post('100000.00');
  expect(retry.status).toBe(201);
  expect(await retry.json()).toEqual(saved);
  expect((await post('200000.00')).status).toBe(409);
  expect(
    (await state.db!.query<{ n: number }>('SELECT count(*)::int n FROM receipts WHERE sale_id=2'))
      .rows[0].n,
  ).toBe(1);
});
it('protects recovery graph data with the same officer scope as the dashboard', async () => {
  const own = await (await call('/recovery/insights')).json();
  const override = await (await call('/recovery/insights?officer_id=5')).json();
  expect(override).toEqual(own);
  expect(own.ageing).toHaveLength(4);
  expect(own.collections).toHaveLength(6);
  expect(own.upcoming).toHaveLength(8);
  const all = await (await call('/recovery/insights', 'GET', undefined, 'admin')).json();
  const sum = (rows: { amount: string }[]) =>
    rows.reduce((total, r) => total + Number(r.amount), 0);
  expect(sum(all.upcoming)).toBeGreaterThan(sum(own.upcoming));
  expect((await call('/recovery/insights?floor_id=-1')).status).toBe(400);
});
it('validates all global filters on each recovery endpoint and scopes customer aggregates', async () => {
  for (const path of ['/sales', '/recovery/dashboard', '/recovery/insights', '/recovery/alerts']) {
    for (const invalid of [
      'floor_id=-1',
      'type_id=abc',
      'status=invalid',
      'officer_id=0',
      'customer_id=-2',
      'q=' + 'x'.repeat(151),
    ])
      expect((await call(path + '?' + invalid)).status).toBe(400);
  }
  const filters = '?customer_id=1&officer_id=5'; // Belongs to the other officer.
  expect((await (await call('/sales' + filters)).json()).total).toBe(0);
  expect((await (await call('/recovery/dashboard' + filters)).json()).totals.sales).toBe(0);
  const insights = await (await call('/recovery/insights' + filters)).json();
  expect(insights.collections.every((row: { amount: string }) => Number(row.amount) === 0)).toBe(
    true,
  );
  const alerts = await (await call('/recovery/alerts' + filters)).json();
  expect(Object.values(alerts).every((group: any) => group.total === 0)).toBe(true);
});

it('rejects base-price overrides, custom groups and manual booking dates', async () => {
  const p = {
    customer_id: 2,
    shop_id: 3,
    plan: { booking_amount: '9000', period_months: 12, larger_installments: 'none' },
  };
  expect(
    (await call('/sales/pricing', 'POST', { customer_id: 2, shop_id: 3, base_price: '1' })).status,
  ).toBe(400);
  expect((await call('/sales/preview', 'POST', { ...p, base_price: '1' })).status).toBe(400);
  expect(
    (await call('/sales/preview', 'POST', { ...p, plan: { ...p.plan, groups: [] } })).status,
  ).toBe(400);
  expect(
    (
      await call(
        '/sales',
        'POST',
        { ...p, payment: { mode: 'cash', received_on: '2000-01-01' }, preview_token: 'x' },
        'officer',
        '20000000-0000-4000-8000-000000000009',
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await call('/sales/2/revisions/preview', 'POST', {
        discount_pct: 10,
        base_price: '1',
        reason: 'Override price',
        expected_version: 1,
      })
    ).status,
  ).toBe(400);
});

it('creates an officer sale with atomic booking, preapproved discount and tracked revisions', async () => {
  const body = {
    customer_id: 2,
    shop_id: 3,
    discount_pct: 10,
    plan: {
      booking_amount: '9000',
      period_months: 12,
      larger_installments: 'quarterly',
    },
  };
  const previewResponse = await call('/sales/preview', 'POST', body);
  expect(previewResponse.status).toBe(200);
  const preview = await previewResponse.json();
  const payload = { ...body, payment: { mode: 'cash' }, preview_token: preview.preview_token },
    key = '20000000-0000-4000-8000-000000000001';
  const created = await call('/sales', 'POST', payload, 'officer', key);
  expect(created.status).toBe(201);
  const saved = await created.json();
  expect(await (await call('/sales', 'POST', payload, 'officer', key)).json()).toEqual(saved);
  const detail = await (await call(`/sales/${saved.sale_id}`)).json();
  expect(Number(detail.sale.received)).toBe(9000);
  expect(detail.sale.discount_pct).toBe('10.00');
  const draft = {
    discount_pct: 15,
    expected_version: detail.sale.revision,
    reason: 'Customer agreed revised discount',
    plan: { mode: 'replace', period_months: 12, larger_installments: 'semiannual' },
    include_overdue: false,
  };
  const revision = await (
    await call(`/sales/${saved.sale_id}/revisions/preview`, 'POST', draft)
  ).json();
  expect(revision.preview_token).toBeTruthy();
  expect(
    (
      await call(
        `/sales/${saved.sale_id}/revisions`,
        'POST',
        { ...draft, preview_token: revision.preview_token },
        'officer',
        '20000000-0000-4000-8000-000000000002',
      )
    ).status,
  ).toBe(200);
  expect((await call('/sales/1/revisions/preview', 'POST', draft)).status).toBe(403);
  expect(
    (await call(`/sales/${saved.sale_id}/revisions/preview`, 'POST', draft, 'accounts')).status,
  ).toBe(403);
  expect(
    (
      await call(`/sales/${saved.sale_id}/revisions/preview`, 'POST', {
        ...draft,
        expected_version: 2,
        include_overdue: true,
      })
    ).status,
  ).toBe(403);
  const versions = await (await call(`/sales/${saved.sale_id}/versions`)).json();
  expect(versions.total).toBe(2);
});

it('requires review before confirming non-cash booking and excludes pending money from principal', async () => {
  const body = {
    customer_id: 2,
    shop_id: 4,
    plan: {
      booking_amount: '9000',
      period_months: 12,
      larger_installments: 'quarterly',
    },
  };
  const preview = await (await call('/sales/preview', 'POST', body)).json();
  const created = await (
    await call(
      '/sales',
      'POST',
      {
        ...body,
        payment: { mode: 'mom', reference: 'MOM-TEST' },
        preview_token: preview.preview_token,
      },
      'officer',
      '20000000-0000-4000-8000-000000000003',
    )
  ).json();
  const pending = await (await call(`/sales/${created.sale_id}`)).json();
  expect(Number(pending.sale.received)).toBe(0);
  const receipt = pending.receipts.items[0];
  expect(receipt.confirmation_status).toBe('pending');
  expect((await call(`/receipts/${receipt.id}/confirm`, 'POST', {}, 'officer')).status).toBe(403);
  const before = await (
    await call(
      `/receipts/${receipt.id}/decision-preview`,
      'POST',
      { action: 'confirm' },
      'accounts',
    )
  ).json();
  expect(before.preview_token).toBeTruthy();
  const result = await call(
    `/receipts/${receipt.id}/confirm`,
    'POST',
    { expected_version: before.expected_version, preview_token: before.preview_token },
    'accounts',
    '20000000-0000-4000-8000-000000000004',
  );
  expect(result.status).toBe(200);
  expect(Number((await (await call(`/sales/${created.sale_id}`)).json()).sale.received)).toBe(9000);
});

it('exports authorized PDF documents and restricts cross-officer documents and payment registers', async () => {
  expect((await call('/documents/schedule?sale_id=1')).status).toBe(403);
  expect((await call('/documents/payments')).status).toBe(403);
  const floors = await (await call('/inventory/floors')).json();
  expect(floors[0].total).toBeGreaterThan(0);
  const pdf = await call('/documents/sales?q=Own');
  expect(pdf.status).toBe(200);
  expect(pdf.headers.get('content-type')).toContain('application/pdf');
  const bytes = Buffer.from(await pdf.arrayBuffer());
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  const pending = (
    await state.db!.query<{ id: number }>(
      "SELECT id FROM receipts WHERE sale_id=2 AND confirmation_status='pending' LIMIT 1",
    )
  ).rows[0];
  expect(
    (
      await call(
        `/receipts/${pending.id}/reject`,
        'POST',
        { reason: 'Bank entry invalidated' },
        'accounts',
        '30000000-0000-4000-8000-000000000002',
      )
    ).status,
  ).toBe(200);
  const rejected = await call(`/documents/receipt?receipt_id=${pending.id}`);
  expect(rejected.status).toBe(200);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfDocument = await getDocument({
    data: new Uint8Array(await rejected.arrayBuffer()),
    useSystemFonts: false,
  }).promise;
  const content = await (await pdfDocument.getPage(1)).getTextContent(),
    text = content.items.map((i) => ('str' in i ? i.str : '')).join(' ');
  expect(text).toContain('Payment acknowledgment');
  expect(text).toContain('REJECTED');
  expect(text).not.toContain('Payment receipt');
  await pdfDocument.cleanup();
});

it('refuses a payment preview when fees change before recording', async () => {
  const body = { sale_id: 2, amount: '1000.00', purpose: 'extra' };
  const preview = await (await call('/receipts/preview', 'POST', body, 'accounts')).json();
  await state.db!.exec(
    'INSERT INTO late_fees(installment_id,accrued) SELECT id,50 FROM installments WHERE sale_id=2 AND seq=0 ON CONFLICT(installment_id) DO UPDATE SET accrued=late_fees.accrued+50',
  );
  const result = await call(
    '/receipts',
    'POST',
    {
      ...body,
      mode: 'cash',
      expected_version: preview.expected_version,
      preview_token: preview.preview_token,
    },
    'accounts',
    '30000000-0000-4000-8000-000000000001',
  );
  expect(result.status).toBe(409);
  expect((await result.json()).error.code).toBe('STALE_PREVIEW');
});

it('exports every matching sale beyond the visible page and never includes another officer', async () => {
  await state.db!
    .exec(`INSERT INTO shops(shop_no,floor_id,area_sqft,rate_per_sqft) SELECT 'EXPORT-'||n,1,1,1000 FROM generate_series(1,105) n;
 INSERT INTO sales(customer_id,shop_id,officer_id,list_price,net_price) SELECT 2,id,4,1000,1000 FROM shops WHERE shop_no LIKE 'EXPORT-%';
 INSERT INTO installments(sale_id,seq,kind,due_date,amount) SELECT s.id,0,'booking','2050-01-01',1000 FROM sales s JOIN shops sh ON sh.id=s.shop_id WHERE sh.shop_no LIKE 'EXPORT-%';`);
  const response = await call('/documents/sales?q=EXPORT&page=1&pageSize=1');
  expect(response.status).toBe(200);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({
    data: new Uint8Array(await response.arrayBuffer()),
    useSystemFonts: false,
  }).promise;
  let text = '';
  for (let p = 1; p <= pdf.numPages; p++) {
    const content = await (await pdf.getPage(p)).getTextContent();
    text += content.items.map((i) => ('str' in i ? i.str : '')).join(' ');
  }
  expect(text).toContain('EXPORT-105');
  expect(text).toContain('EXPORT-1');
  expect(text).not.toContain('Other officer customer');
  await pdf.cleanup();
});

it('reconciles combined schedules, current PDFs and historical snapshots without leaking other officer sales', async () => {
  const db = state.db!;
  const customer = (
    await db.query<{ id: number }>(
      "INSERT INTO customers(name,type_id) VALUES('Combined schedule fixture',1) RETURNING id",
    )
  ).rows[0].id;
  const ids: number[] = [];
  for (let n = 0; n < 3; n++) {
    const shop = (
      await db.query<{ id: number }>(
        'INSERT INTO shops(shop_no,floor_id,area_sqft,rate_per_sqft) VALUES($1,1,1,100000) RETURNING id',
        ['COMBINED-' + n],
      )
    ).rows[0].id;
    const created = (
      await db.query<{ id: number }>(
        "SELECT fn_create_flexible_sale($1,$2,$3,NULL,0,fn_simple_plan(90000,10000,2,'quarterly'),$4::jsonb) id",
        [
          customer,
          shop,
          n === 0 ? 4 : 5,
          JSON.stringify({ mode: n === 2 ? 'bank' : 'cash', reference: 'FIXTURE' }),
        ],
      )
    ).rows[0].id;
    ids.push(created);
    if (n === 2) await db.query("SELECT fn_cancel_sale($1,'Cancelled fixture')", [created]);
  }
  await db.query(
    'INSERT INTO late_fees(installment_id,accrued) SELECT id,123.45 FROM installments WHERE sale_id=$1 AND seq=1',
    [ids[0]],
  );
  const first = await (await call(`/customers/${customer}/schedule?pageSize=1`)).json();
  expect(first.total).toBe(3);
  expect(first.items).toHaveLength(1);
  expect(first.sales.map((s: any) => s.sale_id)).toEqual([ids[0]]);
  expect(Number(first.totals.scheduled)).toBe(100000);
  expect(Number(first.totals.paid)).toBe(10000);
  expect(Number(first.totals.remaining)).toBe(90000);
  expect(Number(first.totals.fees)).toBe(123.45);
  const second = await (await call(`/customers/${customer}/schedule?pageSize=1&page=2`)).json();
  expect(second.items[0].installment_id).not.toBe(first.items[0].installment_id);
  expect(second.totals).toEqual(first.totals);
  const admin = await (
    await call(`/customers/${customer}/schedule?pageSize=1`, 'GET', undefined, 'admin')
  ).json();
  expect(admin.total).toBe(6);
  expect(admin.sales).toHaveLength(2);
  expect(Number(admin.totals.scheduled)).toBe(200000);
  expect((await call(`/customers/${customer}/schedule?sale_id=${ids[1]}`)).status).toBe(403);
  expect((await call(`/customers/1/schedule?sale_id=${ids[0]}`)).status).toBe(400);
  expect(
    (await call(`/customers/${customer}/schedule?sale_id=${ids[2]}`, 'GET', undefined, 'admin'))
      .status,
  ).toBe(404);
  expect((await call(`/customers/${customer}/schedule?sale_id=bad`)).status).toBe(400);
  const empty = await (await call('/customers/1/schedule')).json();
  expect(empty.total).toBe(0);
  expect(empty.sales).toEqual([]);
  const detail = await (await call(`/sales/${ids[0]}`)).json();
  expect(detail.schedule_totals).toEqual(first.totals);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  async function text(path: string, who = 'officer') {
    const response = await call(path, 'GET', undefined, who);
    expect(response.status).toBe(200);
    const pdf = await getDocument({
      data: new Uint8Array(await response.arrayBuffer()),
      useSystemFonts: false,
    }).promise;
    let content = '';
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await (await pdf.getPage(p)).getTextContent();
      content += page.items.map((i) => ('str' in i ? i.str : '')).join(' ');
    }
    await pdf.cleanup();
    return content;
  }
  const current = await text(`/documents/schedule?sale_id=${ids[0]}`);
  expect(current).toContain('123.45');
  expect(current).toContain('Confirmed principal paid');
  expect(current).toContain('COMBINED-0');
  const historical = await text(`/documents/schedule?sale_id=${ids[0]}&version=1`);
  expect(historical).toContain('Historical schedule - version 1');
  expect(historical).toContain('Paid at version issue');
  expect(historical).not.toContain('123.45');
  expect(await text(`/documents/schedule?sale_id=${ids[2]}&version=1`, 'admin')).toContain(
    'Historical',
  );
  const combined = await text(
    `/documents/customer-schedule?customer_id=${customer}&pageSize=1`,
    'admin',
  );
  expect(combined).toContain('COMBINED-0');
  expect(combined).toContain('COMBINED-1');
  expect(combined).not.toContain('COMBINED-2');
  expect(await text(`/documents/customer-schedule?customer_id=${customer}`)).not.toContain(
    'COMBINED-1',
  );
  expect(
    (await call(`/documents/customer-schedule?customer_id=${customer}&sale_id=${ids[1]}`)).status,
  ).toBe(403);
  await db.query("SELECT fn_receive_payment($1,5000,'cash',NULL,current_date,3,'ordinary')", [
    ids[0],
  ]);
  await db.query(
    'SELECT fn_apply_revision($1,(SELECT revision FROM sales WHERE id=$1),100000,5,fn_simple_revision_plan($1,5,\'{"mode":"keep"}\'::jsonb),false,\'Fixture discount revision\')',
    [ids[0]],
  );
  await db.query(
    'INSERT INTO late_fees(installment_id,accrued) SELECT id,77 FROM installments WHERE sale_id=$1 AND seq=2',
    [ids[0]],
  );
  const revised = await (await call(`/customers/${customer}/schedule`)).json();
  expect(Number(revised.totals.scheduled)).toBe(95000);
  expect(revised.items.some((r: any) => r.retired && Number(r.paid_amount) > 0)).toBe(true);
  expect(
    revised.items.some((r: any) => r.retired && Number(r.amount) === 0 && Number(r.fee_due) === 77),
  ).toBe(true);
  expect(
    revised.items.some((r: any) => r.retired && Number(r.amount) === 0 && Number(r.fee_due) === 0),
  ).toBe(false);
  const revisedPdf = await text(`/documents/schedule?sale_id=${ids[0]}`);
  expect(revisedPdf).toContain('retained paid history');
  expect(revisedPdf).toContain('fees remain');
  await db.query("SELECT fn_receive_payment($1,1000,'cash',NULL,current_date,3,'extra')", [ids[0]]);
  const extra = await (await call(`/customers/${customer}/schedule`)).json();
  expect(extra.items.some((r: any) => r.kind === 'extra')).toBe(true);
  expect(Number(extra.totals.scheduled)).toBe(95000);
  expect(Number(extra.totals.fees)).toBe(0);
});

it('exports every customer schedule row across pages in stable date order', async () => {
  const response = await call('/customers/2/schedule?pageSize=1');
  const schedule = await response.json();
  expect(response.status).toBe(200);
  expect(schedule.total).toBeGreaterThan(100);
  expect(schedule.items).toHaveLength(1);
  const pdfResponse = await call('/documents/customer-schedule?customer_id=2&pageSize=1');
  expect(pdfResponse.status).toBe(200);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({
    data: new Uint8Array(await pdfResponse.arrayBuffer()),
    useSystemFonts: false,
  }).promise;
  let text = '';
  for (let p = 1; p <= pdf.numPages; p++) {
    const content = await (await pdf.getPage(p)).getTextContent();
    text += content.items.map((i) => ('str' in i ? i.str : '')).join(' ');
  }
  expect(text).toContain('EXPORT-105');
  expect(pdf.numPages).toBeGreaterThan(1);
  await pdf.cleanup();
});
