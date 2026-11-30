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
  transaction: async (_actor: unknown, fn: () => Promise<unknown>) => fn(),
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
const call = (path: string, method = 'GET', body?: unknown, who = 'officer') =>
  fetch(base + '/api/v1' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Cookie: `aero_access=${who}-token; ${csrfCookie}`,
      'X-CSRF-Token': token,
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
  const post = (amount: string) =>
    fetch(base + '/api/v1/receipts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `aero_access=accounts-token; ${csrfCookie}`,
        'X-CSRF-Token': token,
        'Idempotency-Key': key,
      },
      body: JSON.stringify({ sale_id: 2, amount, mode: 'bank' }),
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
