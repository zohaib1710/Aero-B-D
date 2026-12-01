import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { connect, fail } from './database.mjs';

const apply = process.argv.includes('--apply');
const rehearse = process.argv.includes('--rehearse');
if (apply && rehearse) throw Error('Choose --rehearse or --apply');
const batch = 'AG50-20261201';
const sql = await readFile(new URL('./fixtures/populate-test-sales.sql', import.meta.url), 'utf8');
const sqlHash = createHash('sha256').update(sql).digest('hex');
const target = new URL(process.env.MIGRATION_TARGET_URL);
if (!target.username.includes(new URL(process.env.SUPABASE_URL).hostname.split('.')[0]))
  throw Error('Migration target does not match the configured Supabase project');
if (process.env.ENABLE_JOBS === 'true' || process.env.ENABLE_EMAIL === 'true')
  throw Error('Disable jobs and email before populating test data');
const bin = process.env.PG_BIN || 'C:/Program Files/PostgreSQL/18/bin';
const db = connect(target.href);
const reportPath = resolve('artifacts/test-sales-rehearsal.json');
const quote = (value) => '"' + value.replaceAll('"', '""') + '"';
async function baseline(client) {
  const tables = (
    await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='app' AND table_type='BASE TABLE' ORDER BY table_name",
    )
  ).rows;
  const values = {};
  // One round trip, including all original audit records; no row contents leave the process.
  const query = tables
    .map(
      (t) =>
        `SELECT '${t.table_name}' name,count(*)::int rows,md5(COALESCE(string_agg(md5(to_jsonb(x)::text),'' ORDER BY md5(to_jsonb(x)::text)),'')) digest FROM app.${quote(t.table_name)} x`,
    )
    .join(' UNION ALL ');
  for (const row of (await client.query(query)).rows)
    values[row.name] = { rows: row.rows, digest: row.digest };
  return values;
}
function pgEnv(url) {
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  return {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: local ? 'disable' : 'verify-full',
    PGSSLROOTCERT: process.env.NODE_EXTRA_CA_CERTS,
    PGCONNECT_TIMEOUT: '15',
  };
}
function run(name, args, env) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(join(bin, name + (process.platform === 'win32' ? '.exe' : '')), args, {
      env,
      windowsHide: true,
    });
    let stderr = '';
    child.stdout.resume();
    child.stderr.on('data', (c) => (stderr += c.toString()));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolveRun() : reject(Error(name + ': ' + stderr.slice(0, 3000))),
    );
  });
}
async function summary(client) {
  const result = (
    await client.query(
      "SELECT new_data FROM app.audit_log WHERE action='TEST_SEED' AND row_id=$1",
      [batch],
    )
  ).rows[0];
  if (!result) throw Error('Seed manifest missing');
  const manifest =
    typeof result.new_data === 'string' ? JSON.parse(result.new_data) : result.new_data;
  return {
    manifest,
    totals: (
      await client.query(
        'SELECT count(*)::int sales,(SELECT count(*)::int FROM app.customers) customers FROM app.sales',
      )
    ).rows[0],
    floors: (
      await client.query(
        'SELECT v.* FROM app.v_floor_sales v JOIN app.floors f ON f.id=v.floor_id ORDER BY f.sort_order,f.id',
      )
    ).rows,
    testRecovery: (
      await client.query(
        "SELECT v.status,count(*)::int count FROM app.v_sale_status v JOIN app.customers c ON c.id=v.customer_id WHERE c.name LIKE 'TEST - % [AG50-%]' GROUP BY v.status ORDER BY v.status",
      )
    ).rows,
    testOfficers: (
      await client.query(
        "SELECT u.name,count(*)::int count FROM app.sales s JOIN app.users u ON u.id=s.officer_id JOIN app.customers c ON c.id=s.customer_id WHERE c.name LIKE 'TEST - % [AG50-%]' GROUP BY u.id ORDER BY u.id",
      )
    ).rows,
  };
}
await mkdir('artifacts', { recursive: true });
try {
  await db.connect();
  const existing = (
    await db.query("SELECT 1 FROM app.audit_log WHERE action='TEST_SEED' AND row_id=$1", [batch])
  ).rowCount;
  if (existing) {
    console.log(JSON.stringify({ batch, alreadyPopulated: true, ...(await summary(db)) }, null, 2));
    if (apply || rehearse) throw Error('Dataset already populated; no duplicate sales created');
  } else if (rehearse) {
    const localUrl = new URL(process.env.MIGRATION_SOURCE_URL);
    if (!['localhost', '127.0.0.1', '::1'].includes(localUrl.hostname))
      throw Error('Rehearsal requires a local PostgreSQL connection');
    const admin = connect(localUrl.href);
    const name = 'aero_seed_check_' + Date.now();
    const dump = resolve('artifacts', name + '.dump');
    let copy,
      created = false;
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const snapshot = (await db.query('SELECT pg_export_snapshot() snapshot')).rows[0].snapshot;
      const before = await baseline(db);
      console.log('Exporting a consistent read-only rehearsal copy...');
      await run(
        'pg_dump',
        [
          '--format=custom',
          '--no-password',
          '--schema=app',
          '--schema=auth',
          '--snapshot=' + snapshot,
          '--file=' + dump,
        ],
        pgEnv(target),
      );
      await db.query('ROLLBACK');
      await admin.connect();
      await admin.query(`CREATE DATABASE ${quote(name)} TEMPLATE template0`);
      created = true;
      const copyUrl = new URL(localUrl.href);
      copyUrl.pathname = '/' + name;
      copy = connect(copyUrl.href);
      await copy.connect();
      await copy.query('CREATE SCHEMA app;CREATE SCHEMA auth');
      await run(
        'pg_restore',
        [
          '--exit-on-error',
          '--single-transaction',
          '--no-owner',
          '--no-privileges',
          '--schema=app',
          '--schema=auth',
          '--dbname=' + name,
          dump,
        ],
        pgEnv(copyUrl),
      );
      if (JSON.stringify(await baseline(copy)) !== JSON.stringify(before))
        throw Error('Rehearsal clone differs from source');
      console.log('Rehearsing all 50 sales and reconciliation checks locally...');
      await copy.query('BEGIN');
      await copy.query(sql);
      const result = await summary(copy);
      await copy.query('COMMIT');
      // Verify the duplicate guard independently; its failure must be transaction-safe.
      await copy.query('BEGIN');
      let guarded = false;
      try {
        await copy.query(sql);
      } catch (e) {
        if (e.message.includes('already exists')) guarded = true;
        else throw e;
      }
      await copy.query('ROLLBACK');
      if (!guarded) throw Error('Duplicate seed guard failed');
      await writeFile(
        reportPath,
        JSON.stringify(
          {
            checkedAt: new Date().toISOString(),
            date: (await copy.query('SELECT current_date::text AS business_date')).rows[0]
              .business_date,
            batch,
            sqlHash,
            before,
            passed: true,
            duplicateGuardPassed: true,
            remoteWrites: 0,
            ...result,
          },
          null,
          2,
        ),
      );
      console.log(
        JSON.stringify(
          {
            rehearsal: 'passed',
            duplicateGuardPassed: true,
            totals: result.totals,
            testRecovery: result.testRecovery,
            testOfficers: result.testOfficers,
            remoteWrites: 0,
          },
          null,
          2,
        ),
      );
    } finally {
      await db.query('ROLLBACK').catch(() => {});
      if (copy) await copy.end();
      if (created) await admin.query(`DROP DATABASE ${quote(name)}`);
      await admin.end();
      await unlink(dump).catch(() => {});
    }
  } else if (apply) {
    const rehearsal = JSON.parse(await readFile(reportPath, 'utf8'));
    if (!rehearsal.passed || rehearsal.sqlHash !== sqlHash || rehearsal.batch !== batch)
      throw Error('Run a successful rehearsal of this exact seed first');
    await db.query('BEGIN');
    try {
      await db.query(
        "SET LOCAL lock_timeout='10s';SET LOCAL statement_timeout='120s';SELECT pg_advisory_xact_lock(16001);SELECT pg_advisory_xact_lock(16002)",
      );
      const tables = (
        await db.query(
          "SELECT table_name FROM information_schema.tables WHERE table_schema='app' AND table_type='BASE TABLE' ORDER BY table_name",
        )
      ).rows;
      await db.query(
        'LOCK TABLE ' +
          tables.map((t) => 'app.' + quote(t.table_name)).join(',') +
          ' IN SHARE ROW EXCLUSIVE MODE',
      );
      if (JSON.stringify(await baseline(db)) !== JSON.stringify(rehearsal.before))
        throw Error('Application records changed since rehearsal; rehearse again');
      if (
        (await db.query('SELECT current_date::text AS business_date')).rows[0].business_date !==
        rehearsal.date
      )
        throw Error('Business date changed; rehearse again');
      await db.query(sql);
      const result = await summary(db);
      await db.query('COMMIT');
      await writeFile(
        'artifacts/test-sales-result.json',
        JSON.stringify({ appliedAt: new Date().toISOString(), batch, sqlHash, ...result }, null, 2),
      );
      console.log(
        JSON.stringify(
          {
            applied: true,
            batch,
            totals: result.totals,
            testRecovery: result.testRecovery,
            testOfficers: result.testOfficers,
          },
          null,
          2,
        ),
      );
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  } else {
    console.log(
      'Dry run: add 50 sales and 40 fictional customers; existing data and inventory details preserved.',
    );
    console.log(
      'Use --rehearse to test on a disposable local database, then --apply to populate the configured project.',
    );
  }
} catch (e) {
  console.error('Population stopped:', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
