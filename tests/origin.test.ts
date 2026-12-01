import { expect, it } from 'vitest';
import { allowedOrigin } from '../apps/api/src/origin';

it('accepts equivalent development loopback addresses only on the configured protocol and port', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]'])
    expect(allowedOrigin(`http://${host}:5173`, 'http://localhost:5173', true)).toBe(true);
  for (const origin of [
    'http://127.0.0.1:5174',
    'https://127.0.0.1:5173',
    'http://localhost.evil.example:5173',
    'http://192.168.1.1:5173',
    'http://127.0.0.1:5173/path',
    'null',
  ])
    expect(allowedOrigin(origin, 'http://localhost:5173', true)).toBe(false);
});

it('keeps production origins exact and never aliases a non-loopback application URL', () => {
  expect(allowedOrigin('http://127.0.0.1:5173', 'http://localhost:5173', false)).toBe(false);
  expect(allowedOrigin('https://aero.example', 'https://aero.example/path', false)).toBe(true);
  expect(allowedOrigin('http://localhost:5173', 'https://aero.example', true)).toBe(false);
});
