import { connect, fail, inspect, legacyColumns } from './database.mjs';
const source = connect(process.env.MIGRATION_SOURCE_URL),
  target = connect(process.env.MIGRATION_TARGET_URL);
try {
  await source.connect();
  await target.connect();
  await source.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await target.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const sourceFields = await legacyColumns(source);
  const a = await inspect(source, 'public', sourceFields),
    b = await inspect(target, 'app', sourceFields);
  let mismatches = 0;
  for (const table of Object.keys(a)) {
    if (JSON.stringify(a[table]) !== JSON.stringify(b[table])) {
      console.log('Mismatch:', table);
      mismatches++;
    }
  }
  const fields =
    'sale_id,net_price::text,received::text,balance::text,overdue_amount::text,fee_due::text,status';
  const before = (await source.query(`SELECT ${fields} FROM public.v_sale_status ORDER BY sale_id`))
    .rows;
  const after = (await target.query(`SELECT ${fields} FROM app.v_sale_status ORDER BY sale_id`))
    .rows;
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    console.log('Mismatch: per-sale recovery results');
    mismatches++;
  }
  if (mismatches) throw Error('Reconciliation failed');
  console.log(
    'Reconciled all operational row counts, monetary sums, and per-sale financial status.',
  );
  await source.query('ROLLBACK');
  await target.query('ROLLBACK');
} catch (e) {
  fail(e);
} finally {
  await source.end();
  await target.end();
}
