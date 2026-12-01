import dotenv from 'dotenv';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  APP_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().optional(),
  DATABASE_SSL: z.enum(['true', 'false']).default('true'),
  DATABASE_CA_CERT: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  JOB_SECRET: z.string().optional(),
  COOKIE_SIGNING_SECRET: z.string().min(32).optional(),
  ENABLE_JOBS: z.enum(['true', 'false']).default('false'),
  ENABLE_EMAIL: z.enum(['true', 'false']).default('false'),
  ENABLE_AI: z.enum(['true', 'false']).default('false'),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.literal('openai/gpt-oss-120b').default('openai/gpt-oss-120b'),
  AI_DAILY_REQUEST_LIMIT: z.coerce.number().int().min(1).max(10000).default(100),
  AI_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(100).default(10),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(465),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  SMTP_REPLY_TO: z.string().email().default('info@aerogroupintl.com'),
  SMTP_MAX_PER_MINUTE: z.coerce.number().int().positive().default(5),
  SMTP_MAX_PER_DAY: z.coerce.number().int().positive().default(100),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});
export const config = schema.parse(process.env);
export const production = config.NODE_ENV === 'production';
export const cookieSecret = config.COOKIE_SIGNING_SECRET || randomBytes(32).toString('hex');
if (production) {
  if (!config.COOKIE_SIGNING_SECRET) throw new Error('Production requires COOKIE_SIGNING_SECRET');
  if (
    !config.DATABASE_URL ||
    !config.SUPABASE_URL ||
    !config.SUPABASE_ANON_KEY ||
    !config.SUPABASE_SERVICE_ROLE_KEY
  )
    throw new Error('Production database and Supabase Auth configuration are required');
  if (config.DATABASE_SSL !== 'true' || !config.APP_URL.startsWith('https://'))
    throw new Error('Production requires HTTPS and database TLS');
  if (config.ENABLE_JOBS === 'true' && (!config.JOB_SECRET || config.JOB_SECRET.length < 32))
    throw new Error('Enabled jobs require a secret of at least 32 characters');
}
