import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { connect, fail } from './database.mjs';
const apply = process.argv.includes('--apply');
const client = connect(process.env.MIGRATION_TARGET_URL);
try {
  await client.connect();
  const files = (await readdir('supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
  const tracked = (await client.query("SELECT to_regclass('app.schema_migrations') tracked"))
    .rows[0].tracked;
  if (!tracked && (await client.query("SELECT to_regclass('app.sales') sales")).rows[0].sales)
    throw Object.assign(Error('Existing app schema has no migration history'), {
      code: 'MIGRATION_HISTORY_MISSING',
    });
  const applied = tracked
    ? (await client.query('SELECT name,checksum FROM app.schema_migrations ORDER BY name')).rows
    : [];
  for (const row of applied) {
    if (!files.includes(row.name))
      throw Object.assign(Error('Applied migration file is missing'), {
        code: 'MIGRATION_FILE_MISSING',
      });
    const checksum = createHash('sha256')
      .update(await readFile('supabase/migrations/' + row.name, 'utf8'))
      .digest('hex');
    if (checksum !== row.checksum)
      throw Object.assign(Error('Applied migration checksum changed'), {
        code: 'MIGRATION_CHECKSUM_MISMATCH',
      });
  }
  const pending = files.filter((name) => !applied.some((row) => row.name === name));
  if (!apply) {
    console.log('Dry run: connected to MIGRATION_TARGET_URL. No changes made.');
    console.log('Already applied:', applied.map((row) => row.name).join(', ') || 'none');
    console.log('Pending:', pending.join(', ') || 'none');
    console.log(
      'Review the target and complete the release rehearsal before running npm run db:migrate -- --apply.',
    );
  } else {
    await client.query('CREATE SCHEMA IF NOT EXISTS app');
    await client.query(
      'CREATE TABLE IF NOT EXISTS app.schema_migrations(name text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())',
    );
    await client.query('SELECT pg_advisory_lock(16001)');
    for (const name of files) {
      const sql = await readFile('supabase/migrations/' + name, 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const previous = (
        await client.query('SELECT checksum FROM app.schema_migrations WHERE name=$1', [name])
      ).rows[0];
      if (previous) {
        if (previous.checksum !== checksum)
          throw Error('A previously applied migration changed: ' + name);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO app.schema_migrations(name,checksum) VALUES($1,$2)', [
          name,
          checksum,
        ]);
        await client.query('COMMIT');
        console.log('Applied', name);
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    }
    console.log(
      'Migrations complete. Apply supabase/runtime-role.sql with the migration administrator.',
    );
  }
} catch (e) {
  fail(e);
} finally {
  await client.end();
}
