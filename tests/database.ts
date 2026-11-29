import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
export const sqlFile = (file: string) => readFile(new URL('../' + file, import.meta.url), 'utf8');
export async function createDatabase(modern = true) {
  const db = new PGlite();
  if (modern) {
    await db.exec('CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);');
    for (const f of (await readdir(new URL('../supabase/migrations', import.meta.url))).sort())
      await db.exec(await sqlFile('supabase/migrations/' + f));
    await db.exec('SET search_path=app,pg_catalog;');
  } else {
    await db.exec(
      (await sqlFile('db/01_schema.sql')).replace('CREATE EXTENSION IF NOT EXISTS pgcrypto;', ''),
    );
    await db.exec(await sqlFile('db/02_procedures.sql'));
  }
  await db.exec("SET timezone='Asia/Karachi';");
  await db.exec(
    (await sqlFile('db/03_seed.sql')).replace(
      /crypt\('[^']+',\s*gen_salt\('bf'\)\)/g,
      "'unused-legacy-test-hash'",
    ),
  );
  return db;
}
