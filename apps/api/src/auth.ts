import { createClient } from '@supabase/supabase-js';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { Staff } from '@aero-group/contracts';
import { config, production } from './config.js';
import { allowedOrigin } from './origin.js';
import { authRateLimitKey } from './rate-limit.js';
import { query } from './db.js';
import { handler, HttpError } from './http.js';
import { clearStaffConversations } from './modules/assistant/service.js';
const options = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};
export function authClient() {
  if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY)
    throw new HttpError(
      503,
      'AUTH_NOT_CONFIGURED',
      'Sign-in is not set up yet. Contact your administrator.',
    );
  return createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, options);
}
export function adminClient() {
  if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY)
    throw new HttpError(
      503,
      'AUTH_NOT_CONFIGURED',
      'Staff accounts are not set up yet. Contact your administrator.',
    );
  return createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, options);
}
const cookieOptions = {
  httpOnly: true,
  secure: production,
  sameSite: 'lax' as const,
  path: '/api/v1',
};
function setSession(
  res: Response,
  session: { access_token: string; refresh_token: string; expires_in: number },
) {
  res.cookie('aero_access', session.access_token, {
    ...cookieOptions,
    maxAge: session.expires_in * 1000,
  });
  res.cookie('aero_refresh', session.refresh_token, {
    ...cookieOptions,
    maxAge: 12 * 60 * 60 * 1000,
  });
}
function clearSession(res: Response) {
  res.clearCookie('aero_access', cookieOptions);
  res.clearCookie('aero_refresh', cookieOptions);
  res.clearCookie('aero_password_flow', cookieOptions);
  res.clearCookie('aero_csrf', cookieOptions);
}
export function sameSecret(a: string, b: string) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function csrf(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('Origin');
  if (origin && !allowedOrigin(origin, config.APP_URL, config.NODE_ENV === 'development'))
    return next(
      new HttpError(
        403,
        'INVALID_ORIGIN',
        'Open the system from its official address and try again.',
      ),
    );
  const token = req.get('X-CSRF-Token');
  if (!token || !req.cookies?.aero_csrf || !sameSecret(token, req.cookies.aero_csrf))
    return next(new HttpError(403, 'CSRF_FAILED', 'Please refresh the page and try again'));
  next();
}
async function identity(req: Request, res: Response) {
  const client = authClient();
  let access = req.cookies?.aero_access as string | undefined;
  let result = access ? await client.auth.getUser(access) : null;
  if (!result || result.error) {
    const refresh = req.cookies?.aero_refresh;
    if (!refresh) throw new HttpError(401, 'LOGIN_REQUIRED', 'Please sign in');
    const refreshed = await client.auth.refreshSession({ refresh_token: refresh });
    if (refreshed.error || !refreshed.data.session) {
      clearSession(res);
      throw new HttpError(401, 'SESSION_EXPIRED', 'Please sign in again');
    }
    setSession(res, refreshed.data.session);
    access = refreshed.data.session.access_token;
    result = await client.auth.getUser(access);
  }
  if (result.error || !result.data.user)
    throw new HttpError(401, 'SESSION_EXPIRED', 'Please sign in again');
  return { id: result.data.user.id, access: access! };
}
export const authenticate = (req: Request, res: Response, next: NextFunction) => {
  (async () => {
    const auth = await identity(req, res);
    const user = (
      await query<Staff>(
        'SELECT id,auth_user_id,name,email,role,active FROM app.users WHERE auth_user_id=$1 AND active',
        [auth.id],
      )
    ).rows[0];
    if (!user)
      throw new HttpError(
        403,
        'ACCOUNT_DISABLED',
        'Your staff account is inactive or has not been assigned',
      );
    req.staff = user;
    next();
  })().catch(next);
};
const router = Router();
router.get('/csrf', (_req, res) => {
  const token = randomBytes(32).toString('hex');
  res.cookie('aero_csrf', token, { ...cookieOptions, maxAge: 12 * 60 * 60 * 1000 });
  res.json({ token });
});
router.use(csrf);
const limit = rateLimit({
  keyGenerator: (req) => authRateLimitKey(req),
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMIT', message: 'Too many attempts. Please try again later.' } },
});
router.post(
  '/login',
  limit,
  handler(async (req, res) => {
    const body = z
      .object({ email: z.string().email(), password: z.string().min(1).max(200) })
      .parse(req.body);
    const client = authClient();
    const { data, error } = await client.auth.signInWithPassword(body);
    if (error || !data.session)
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
    const staff = (
      await query<Staff>(
        'SELECT id,name,email,role,active FROM app.users WHERE auth_user_id=$1 AND active',
        [data.user.id],
      )
    ).rows[0];
    if (!staff)
      throw new HttpError(
        403,
        'ACCOUNT_DISABLED',
        'Your staff account is inactive or has not been assigned',
      );
    setSession(res, data.session);
    res.json({ user: staff });
  }),
);
router.post(
  '/forgot-password',
  limit,
  handler(async (req, res) => {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    await authClient().auth.resetPasswordForEmail(email, {
      redirectTo: new URL('/api/v1/auth/confirm', config.APP_URL).href,
    });
    res.json({ message: 'If this staff account exists, a reset link will be sent.' });
  }),
);
router.get(
  '/confirm',
  handler(async (req, res) => {
    const { token_hash, type } = z
      .object({ token_hash: z.string().min(1).max(1024), type: z.enum(['invite', 'recovery']) })
      .parse(req.query);
    const { data, error } = await authClient().auth.verifyOtp({ token_hash, type });
    if (error || !data.session)
      throw new HttpError(400, 'INVALID_LINK', 'This link is invalid or has expired');
    setSession(res, data.session);
    res.cookie('aero_password_flow', `${data.user!.id}:${Date.now() + 15 * 60 * 1000}`, {
      ...cookieOptions,
      signed: true,
      maxAge: 15 * 60 * 1000,
    });
    res.redirect(new URL('/reset-password', config.APP_URL).href);
  }),
);
router.post(
  '/reset-password',
  limit,
  handler(async (req, res) => {
    const flow = req.signedCookies?.aero_password_flow;
    if (typeof flow !== 'string' || Number(flow.split(':')[1]) < Date.now())
      throw new HttpError(403, 'RESET_LINK_REQUIRED', 'Open the password link in your email first');
    const { password } = z.object({ password: z.string().min(12).max(128) }).parse(req.body);
    const auth = await identity(req, res);
    if (flow.split(':')[0] !== auth.id)
      throw new HttpError(403, 'RESET_LINK_REQUIRED', 'Open a reset link for this account first');
    const { error } = await adminClient().auth.admin.updateUserById(auth.id, { password });
    if (error) throw new HttpError(400, 'PASSWORD_UPDATE_FAILED', 'Could not update your password');
    clearSession(res);
    res.json({ message: 'Password updated. Please sign in.' });
  }),
);
router.post(
  '/logout',
  handler(async (req, res) => {
    const access = req.cookies?.aero_access;
    if (access) {
      try {
        const result = await authClient().auth.getUser(access);
        if (result.data.user) {
          const staff = (
            await query('SELECT id FROM app.users WHERE auth_user_id=$1', [result.data.user.id])
          ).rows[0];
          if (staff) clearStaffConversations(staff.id);
        }
        await adminClient().auth.admin.signOut(access, 'local');
      } catch {
        /* Cookie clearing must work even during an Auth outage. */
      }
    }
    clearSession(res);
    res.json({ ok: true });
  }),
);
router.get('/me', authenticate, (req, res) => res.json({ user: req.staff }));
export default router;
