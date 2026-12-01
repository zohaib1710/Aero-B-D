import { afterEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  DATABASE_URL: 'postgresql://unused:unused@localhost/unused',
  DATABASE_SSL: 'true',
  DATABASE_CA_CERT: undefined as string | undefined,
  DATABASE_POOL_MAX: 2,
}));
vi.mock('../apps/api/src/config.js', () => ({ config: state }));
afterEach(() => {
  state.DATABASE_CA_CERT = undefined;
  vi.resetModules();
});

it('keeps certificate verification enabled with the normal trust store', async () => {
  const { pool } = await import('../apps/api/src/db');
  expect(pool.options.ssl).toEqual({ rejectUnauthorized: true });
  expect(pool.options.max).toBe(2);
  await pool.end();
});

for (const ca of ['CERTIFICATE\nCONTENTS', 'CERTIFICATE\\nCONTENTS'])
  it(`accepts ${ca.includes('\\n') ? 'escaped' : 'multiline'} CA text without disabling verification`, async () => {
    state.DATABASE_CA_CERT = ca;
    const { pool } = await import('../apps/api/src/db');
    expect(pool.options.ssl).toEqual({ rejectUnauthorized: true, ca: 'CERTIFICATE\nCONTENTS' });
    await pool.end();
  });
