import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { connect, fail } from './database.mjs';
const apply = process.argv.includes('--apply');
const client = connect(process.env.MIGRATION_TARGET_URL);
try {
  await client.connect();
  const files = (await readdir('supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
  if (!apply) {
    console.log('Dry run: migrations to apply to MIGRATION_TARGET_URL:', files.join(', '));
    console.log(
      'Use npm run db:migrate -- --apply after confirming the target is an empty Supabase project.',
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
