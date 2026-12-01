import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, types, type PoolClient, type QueryResultRow } from 'pg';
import { config } from './config.js';
types.setTypeParser(1082, (v) => v); // DATE values are business dates, never JS Date objects.
types.setTypeParser(1700, (v) => v); // NUMERIC must not pass through IEEE floating point.
const context = new AsyncLocalStorage<PoolClient>();
export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  max: config.DATABASE_POOL_MAX,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  ssl:
    config.DATABASE_SSL === 'true'
      ? {
          rejectUnauthorized: true,
          ...(config.DATABASE_CA_CERT ? { ca: config.DATABASE_CA_CERT.replace(/\\n/g, '\n') } : {}),
        }
      : false,
  options: '-c search_path=app,pg_catalog -c timezone=Asia/Karachi -c statement_timeout=15000',
});
pool.on('error', (error) => {
  // An idle connection failure must not terminate the web process or log a URL.
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'database_pool_error',
      code: (error as { code?: string }).code || 'CONNECTION_ERROR',
    }),
  );
});
export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
) {
  return (context.getStore() || pool).query<T>(sql, params);
}
export async function transaction<T>(
  actor: number | null,
  fn: () => Promise<T>,
  readOnly = false,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    await client.query(
      "SELECT set_config('app.actor_id',$1,true),set_config('TimeZone','Asia/Karachi',true)",
      [actor?.toString() || ''],
    );
    const result = await context.run(client, fn);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
export const financialLock = () => query('SELECT pg_advisory_xact_lock(16002)');
