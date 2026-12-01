import express, { type Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { expect, it, vi } from 'vitest';
import { authRateLimitKey } from '../apps/api/src/rate-limit';

const request = (headers: Record<string, string> = {}, ip = '192.0.2.1') =>
  ({
    get: (name: string) => headers[name.toLowerCase()],
    ip,
    socket: { remoteAddress: '127.0.0.1' },
  }) as Request;

it('uses the validated Vercel client address and groups IPv6 clients safely', () => {
  expect(authRateLimitKey(request({ 'x-vercel-forwarded-for': '198.51.100.9' }), true)).toBe(
    '198.51.100.9',
  );
  const address = '2001:db8:abcd:1200::1';
  expect(authRateLimitKey(request({ 'x-vercel-forwarded-for': address }), true)).toBe(
    ipKeyGenerator(address),
  );
});

it('ignores platform headers outside Vercel and never trusts raw Forwarded values', () => {
  const req = request({
    'x-vercel-forwarded-for': '198.51.100.9',
    'x-forwarded-for': '198.51.100.10',
    forwarded: 'for=198.51.100.11',
  });
  expect(authRateLimitKey(req, false)).toBe('192.0.2.1');
  for (const value of ['', 'not-an-ip', '198.51.100.1, 198.51.100.2', '198.51.100.1:1234'])
    expect(
      authRateLimitKey(
        request({ 'x-vercel-forwarded-for': value, forwarded: 'for=203.0.113.9' }),
        true,
      ),
    ).toBe('192.0.2.1');
});

it('handles Forwarded headers without warnings while retaining per-client throttling', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const app = express();
  app.use(
    rateLimit({
      windowMs: 60000,
      limit: 2,
      keyGenerator: (req) => authRateLimitKey(req, true),
    }),
  );
  app.get('/', (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
    const call = (ip: string, spoofed = '203.0.113.10') =>
      fetch(url, {
        headers: { 'x-vercel-forwarded-for': ip, Forwarded: `for=${spoofed};proto=https` },
      });
    expect((await call('198.51.100.1')).status).toBe(200);
    expect((await call('198.51.100.1')).status).toBe(200);
    expect((await call('198.51.100.1', '203.0.113.99')).status).toBe(429);
    expect((await call('198.51.100.2')).status).toBe(200);
    expect(errors).not.toHaveBeenCalled();
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    errors.mockRestore();
  }
});
