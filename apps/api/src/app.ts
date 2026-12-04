import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { fileURLToPath } from 'node:url';
import { business } from '@aero-group/contracts';
import { config, cookieSecret } from './config.js';
import { query } from './db.js';
import { errorHandler, requestContext, handler, HttpError } from './http.js';
import auth, { authenticate, csrf, sameSecret } from './auth.js';
import customers from './modules/customers/router.js';
import sales from './modules/sales/router.js';
import payments from './modules/payments/router.js';
import setup from './modules/setup/router.js';
import staged from './modules/setup/staged.js';
import admin from './modules/admin/router.js';
import recovery from './modules/recovery/router.js';
import assistant from './modules/assistant/router.js';
import documents from './modules/documents/router.js';
import { runNightly, dispatch } from './modules/recovery/jobs.js';
export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.TRUST_PROXY_HOPS);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  }),
);
app.use(requestContext);
app.use(express.json({ limit: '64kb' }));
app.use(cookieParser(cookieSecret));
app.get('/health', (_req, res) => res.json({ ok: true, app: 'Aero Group' }));
app.get(
  '/ready',
  handler(async (_req, res) => {
    await query('SELECT 1 FROM app.business_profile');
    if (
      !(
        await query(
          "SELECT 1 FROM app.schema_migrations WHERE name='202612040003_booking_discount.sql'",
        )
      ).rowCount
    )
      throw new HttpError(
        503,
        'MIGRATION_REQUIRED',
        'The booking-discount database migration must be applied before this release is ready',
      );
    res.json({ ok: true });
  }),
);
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.get(
  '/api/v1/branding',
  handler(async (_req, res) => {
    try {
      const row = (
        await query(
          'SELECT organization,description,website,email,phone,mobile,address FROM app.business_profile WHERE id',
        )
      ).rows[0];
      res.json({ ...business, ...row });
    } catch {
      res.json(business);
    }
  }),
);
app.post(
  '/api/v1/internal/:job',
  handler(async (req, res) => {
    const token = req.get('Authorization')?.replace(/^Bearer /, '');
    if (
      !config.JOB_SECRET ||
      config.JOB_SECRET.length < 32 ||
      !token ||
      !sameSecret(token, config.JOB_SECRET)
    )
      throw new HttpError(401, 'INVALID_JOB_TOKEN', 'Invalid job credential');
    if (req.params.job === 'nightly') res.json(await runNightly());
    else if (req.params.job === 'dispatch') res.json(await dispatch());
    else throw new HttpError(404, 'NOT_FOUND', 'Job not found');
  }),
);
app.use('/api/v1/auth', auth);
app.use(
  '/api/v1',
  authenticate,
  csrf,
  customers,
  sales,
  payments,
  setup,
  staged,
  admin,
  recovery,
  assistant,
  documents,
);
app.use('/api', (_req, _res, next) =>
  next(new HttpError(404, 'NOT_FOUND', 'API endpoint not found')),
);
const web = fileURLToPath(new URL('../../web/dist', import.meta.url));
app.use(express.static(web, { index: false, maxAge: '1h' }));
app.get('/{*path}', (_req, res, next) =>
  res.sendFile('index.html', { root: web }, (error) => error && next(error)),
);
app.use(errorHandler);
