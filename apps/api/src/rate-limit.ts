import { isIP } from 'node:net';
import type { Request } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';

export function authRateLimitKey(req: Request, vercel = process.env.VERCEL === '1'): string {
  // Only Vercel's runtime may supply this trusted platform header. Do not trust
  // arbitrary Forwarded/X-Forwarded-For values submitted directly by clients.
  if (vercel) {
    const address = req.get('x-vercel-forwarded-for')?.trim();
    if (address && isIP(address)) return ipKeyGenerator(address);
  }
  // Outside Vercel, Express applies the configured proxy-hop trust policy.
  return ipKeyGenerator(req.ip || req.socket.remoteAddress || 'unknown');
}
