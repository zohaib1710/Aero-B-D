import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { connect } from './database.mjs';
const migration = process.env.REHEARSAL_MIGRATION || '202612010003_staged_sales.sql';
const source = connect(process.env.MIGRATION_TARGET_URL, { connectionTimeoutMillis: 20000 }),
  copy = new PGlite();
const financial = [
  'sales',
  'installments',
  'receipts',
  'receipt_allocations',
  'late_fees',
  'followups',
  'reminders',
  'settings',
  'sale_versions',
  'installment_adjustments',
  'shops',
  'floors',
  'sale_documents',
  'terms_versions',
];
let stage = 'initialize';
try {
  stage = 'source_connect';
  await source.connect();
  await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const applied = (
    await source.query('SELECT name FROM app.schema_migrations ORDER BY name')
  ).rows.map((r) => r.name);
  if (applied.includes(migration)) throw Error('ALREADY_APPLIED');
  const files = (await readdir('supabase/migrations'))
    .filter((n) => n.endsWith('.sql') && n < migration)
    .sort();
  if (files.some((n) => !applied.includes(n))) throw Error('PREVIOUS_MIGRATIONS_MISSING');
  stage = 'create_clone';
  await copy.exec('CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY)');
  for (const name of files) await copy.exec(await readFile('supabase/migrations/' + name, 'utf8'));
  await copy.exec(
    "SET search_path=app,pg_catalog;SET timezone='Asia/Karachi';SET session_replication_role=replica;",
  );
  const tables = (
    await copy.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='app' AND table_type='BASE TABLE' ORDER BY table_name",
    )
  ).rows.map((r) => r.table_name);
  stage = 'clear_clone';
  await copy.exec('TRUNCATE ' + tables.map((t) => '"' + t + '"').join(',') + ' RESTART IDENTITY');
  let records = 0;
  for (const table of tables) {
    stage = 'copy_' + table;
    const columns = (
      await source.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='app' AND table_name=$1 ORDER BY ordinal_position",
        [table],
      )
    ).rows.map((r) => r.column_name);
    const names = columns.map((n) => '"' + n + '"').join(',');
    const rows = (await source.query(`SELECT ${names} FROM app."${table}"`)).rows;
    for (const row of rows)
      await copy.query(
        `INSERT INTO "${table}"(${names}) VALUES(${columns.map((_, i) => '$' + (i + 1)).join(',')})`,
        columns.map((n) => row[n]),
      );
    records += rows.length;
    const serials = (
      await copy.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='app' AND table_name=$1 AND column_default LIKE 'nextval%'",
        [table],
      )
    ).rows;
    for (const { column_name: c } of serials)
      await copy.query(
        `SELECT setval(pg_get_serial_sequence('app."${table}"',$1),GREATEST(COALESCE((SELECT max("${c}") FROM "${table}"),0),1),(SELECT count(*)>0 FROM "${table}"))`,
        [c],
      );
  }
  await source.query('ROLLBACK');
  await source.end();
  await copy.exec(
    'INSERT INTO auth.users(id) SELECT DISTINCT auth_user_id FROM users WHERE auth_user_id IS NOT NULL;SET session_replication_role=origin;',
  );
  const principalIssues = (
    await copy.query(
      `SELECT i.id installment_id,i.sale_id,i.paid_amount::text recorded_paid,COALESCE(sum(a.amount) FILTER(WHERE NOT r.is_reversed),0)::text allocated FROM installments i LEFT JOIN receipt_allocations a ON a.installment_id=i.id LEFT JOIN receipts r ON r.id=a.receipt_id GROUP BY i.id HAVING i.paid_amount<>COALESCE(sum(a.amount) FILTER(WHERE NOT r.is_reversed),0) ORDER BY i.id`,
    )
  ).rows;
  await mkdir('artifacts', { recursive: true });
  await writeFile(
    'artifacts/staged-sales-preflight.json',
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        remoteWrites: 0,
        principalAllocationIssues: principalIssues,
      },
      null,
      2,
    ),
  );
  if (principalIssues.length) {
    console.error(
      'Conversion blocked:',
      principalIssues.length,
      'installment allocation mismatches. See artifacts/staged-sales-preflight.json. No remote data changed.',
    );
    process.exitCode = 1;
  } else {
    const fields = {},
      baseline = {};
    async function digest(table) {
      const key = table === 'settings' ? 'key' : 'id';
      return (
        await copy.query(
          `SELECT count(*)::text count,md5(COALESCE(string_agg(md5(to_jsonb(r)::text),'' ORDER BY "${key}"),'')) digest FROM (SELECT ${fields[table]} FROM "${table}") r`,
        )
      ).rows[0];
    }
    for (const t of financial) {
      fields[t] = (
        await copy.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema='app' AND table_name=$1 ORDER BY ordinal_position",
          [t],
        )
      ).rows
        .map((c) => '"' + c.column_name + '"')
        .join(',');
      baseline[t] = await digest(t);
    }
    const before = (
      await copy.query(
        'SELECT sale_id,received::text,balance::text,fee_due::text,status FROM v_sale_status ORDER BY sale_id',
      )
    ).rows;
    stage = 'conversion';
    await copy.exec('BEGIN');
    await copy.exec(await readFile('supabase/migrations/' + migration, 'utf8'));
    for (const t of financial)
      if (JSON.stringify(await digest(t)) !== JSON.stringify(baseline[t]))
        throw Error('RECONCILIATION_' + t);
    const after = (
      await copy.query(
        'SELECT sale_id,received::text,balance::text,fee_due::text,status FROM v_sale_status ORDER BY sale_id',
      )
    ).rows;
    if (JSON.stringify(before) !== JSON.stringify(after)) throw Error('RECONCILIATION_BALANCES');
    await copy.exec('ROLLBACK');
    console.log(
      JSON.stringify(
        {
          rehearsal: 'passed',
          migration,
          recordsCopied: records,
          salesReconciled: before.length,
          financialTables: financial,
          remoteWrites: 0,
          backupFileCreated: false,
        },
        null,
        2,
      ),
    );
  }
} catch (e) {
  console.error(
    'Rehearsal failed:',
    stage,
    e.code ||
      (/timeout/i.test(e.message)
        ? 'SOURCE_CONNECTION_TIMEOUT'
        : /certificate|ssl|tls/i.test(e.message)
          ? 'SOURCE_TLS_ERROR'
          : /^[A-Z_]+$/.test(e.message)
            ? e.message
            : 'CONVERSION_CHECK_FAILED'),
    e.name,
  );
  if (String(e.message).startsWith('Conversion stopped:')) console.error(e.message);
  await source.query('ROLLBACK').catch(() => {});
  await source.end().catch(() => {});
  process.exitCode = 1;
} finally {
  await copy.close();
}
