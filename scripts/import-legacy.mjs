import { connect, fail, tables, inspect, legacyColumns } from './database.mjs';
const apply = process.argv.includes('--apply');
if (process.env.ENABLE_EMAIL === 'true' || process.env.ENABLE_JOBS === 'true')
  throw Error('Disable jobs and email before importing');
if (!process.env.MIGRATION_SOURCE_URL || !process.env.MIGRATION_TARGET_URL)
  throw Error('Set MIGRATION_SOURCE_URL and MIGRATION_TARGET_URL explicitly');
if (process.env.MIGRATION_SOURCE_URL === process.env.MIGRATION_TARGET_URL)
  throw Error('Source and target must differ');
const source = connect(process.env.MIGRATION_SOURCE_URL),
  target = connect(process.env.MIGRATION_TARGET_URL);
try {
  await source.connect();
  await target.connect();
  await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const sourceFields = await legacyColumns(source);
  const baseline = await inspect(source, 'public', sourceFields);
  console.log(
    'Source row counts:',
    JSON.stringify(Object.fromEntries(Object.entries(baseline).map(([k, v]) => [k, v.count]))),
  );
  if (!apply) {
    console.log('Dry run only. Take and safely store a source snapshot before using --apply.');
  } else {
    if (process.env.MIGRATION_SNAPSHOT_CONFIRMED !== 'yes')
      throw Error('Take a source snapshot and set MIGRATION_SNAPSHOT_CONFIRMED=yes');
    await target.query('BEGIN');
    await target.query('SELECT pg_advisory_xact_lock(16001)');
    for (const table of tables) {
      if (
        Number((await target.query(`SELECT count(*)::text n FROM app."${table}"`)).rows[0].n) !== 0
      )
        throw Error('Import target must contain no operational data');
    }
    await target.query('SET LOCAL session_replication_role=replica');
    for (const table of tables) {
      const sourceColumns = (
        await source.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",
          [table],
        )
      ).rows
        .map((r) => r.column_name)
        .filter((c) => !(table === 'users' && c === 'password_hash'));
      const targetColumns = (
        await target.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema='app' AND table_name=$1",
          [table],
        )
      ).rows.map((r) => r.column_name);
      const columns = sourceColumns.filter((c) => targetColumns.includes(c));
      const names = columns.map((c) => '"' + c + '"').join(',');
      const insertColumns =
        table === 'sales' && targetColumns.includes('original_property_price')
          ? [...columns, 'original_property_price']
          : columns;
      const insertNames = insertColumns.map((c) => '"' + c + '"').join(',');
      const order = table === 'settings' ? 'key' : 'id';
      let offset = 0;
      while (true) {
        const rows = (
          await source.query(
            `SELECT ${names} FROM public."${table}" ORDER BY "${order}" LIMIT 500 OFFSET $1`,
            [offset],
          )
        ).rows;
        if (!rows.length) break;
        for (const row of rows)
          await target.query(
            `INSERT INTO app."${table}"(${insertNames}) VALUES(${insertColumns.map((_, i) => '$' + (i + 1)).join(',')})`,
            insertColumns.map((c) => (c === 'original_property_price' ? row.list_price : row[c])),
          );
        offset += rows.length;
      }
    }
    const imported = await inspect(target, 'app', sourceFields);
    const mismatched = tables.filter(
      (table) => JSON.stringify(baseline[table]) !== JSON.stringify(imported[table]),
    );
    if (mismatched.length) {
      console.error('Reconciliation mismatch in tables:', mismatched.join(', '));
      throw Error('Reconciliation failed; import rolled back');
    }
    for (const table of tables.filter((t) => t !== 'settings'))
      await target.query(
        `SELECT setval(pg_get_serial_sequence('app.${table}','id'),GREATEST(COALESCE((SELECT max(id) FROM app."${table}"),0),1),(SELECT count(*)>0 FROM app."${table}"))`,
      );
    await target.query('SET LOCAL session_replication_role=origin');
    await target.query('SELECT app.fn_install_tenant_discount_policy()');
    await target.query(
      "UPDATE app.receipts SET confirmation_status=CASE WHEN cheque_status IN ('received','bounced') THEN 'pending' ELSE 'confirmed' END",
    );
    await target.query('SELECT app.fn_install_flexible_baselines()');
    await target.query('COMMIT');
    console.log(
      'Import committed. Historical password hashes were intentionally excluded. Run db:reconcile, link staff identities, and keep jobs/email disabled until sign-off.',
    );
  }
  await source.query('COMMIT');
} catch (e) {
  await target.query('ROLLBACK').catch(() => {});
  await source.query('ROLLBACK').catch(() => {});
  fail(e);
} finally {
  await source.end();
  await target.end();
}
