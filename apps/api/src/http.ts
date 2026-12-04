import type { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import pino from 'pino';
import { businessMessage } from './messages.js';
import type { Role, Staff } from '@aero-group/contracts';
import { transaction } from './db.js';
export const logger = pino({
  base: undefined,
  redact: [
    'req.headers',
    'password',
    'token',
    'refresh_token',
    'email',
    'cnic',
    'phone',
    'DATABASE_URL',
  ],
});
declare global {
  namespace Express {
    interface Request {
      staff: Staff;
      requestId: string;
    }
  }
}
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function requestContext(req: Request, res: Response, next: NextFunction) {
  req.requestId = randomUUID();
  res.setHeader('X-Request-ID', req.requestId);
  next();
}
export const handler =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res)).catch(next);
  };
export const endpoint = (fn: (req: Request) => Promise<unknown>, status = 200) =>
  handler(async (req, res) => {
    const result = await transaction(req.staff?.id || null, () => fn(req));
    res.status(status).json(result);
  });
export function requireRoles(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.staff || !roles.includes(req.staff.role))
      return next(new HttpError(403, 'FORBIDDEN', 'Your role cannot perform this action'));
    next();
  };
}
export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction) {
  const e = error as Error & { status?: number; code?: string };
  if (res.headersSent) return;
  let status = 500,
    code = 'INTERNAL_ERROR',
    message = 'Something went wrong. Please try again.';
  let details: unknown;
  if ((e as { type?: string }).type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'The information could not be read. Refresh the page and try again.';
  } else if ((e as { type?: string }).type === 'entity.too.large') {
    status = 413;
    code = 'REQUEST_TOO_LARGE';
    message = 'That is too much information to save at once. Shorten it and try again.';
  } else if (e instanceof ZodError) {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = 'Please correct the following and try again.';
    details = e.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
  } else if (e instanceof HttpError) {
    status = e.status;
    code = e.code;
    message = e.message;
  } else if (e.code === 'P0001') {
    status = 400;
    code = 'BUSINESS_RULE';
    message = businessMessage(e.message);
  } else if (e.code === '23505') {
    status = 409;
    code = 'DUPLICATE';
    message = 'This has already been added. Check the existing records.';
  } else if (e.code === '23503' || e.code === '23514' || e.code === '22007' || e.code === '22008') {
    status = 400;
    code = 'INVALID_RELATION';
    message =
      'One of the values is not allowed, or a record it depends on is missing. Check your entries.';
  } else if (['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', '42P01', '3F000'].includes(e.code || '')) {
    status = 503;
    code = 'DATABASE_UNAVAILABLE';
    message = 'The system cannot reach its records right now. Wait a minute and try again.';
  }
  if (status >= 500)
    logger.error(
      { requestId: req.requestId, code: (e as { code?: string }).code || e.name },
      'Request failed',
    );
  res.status(status).json({ error: { code, message, details, requestId: req.requestId } });
}
