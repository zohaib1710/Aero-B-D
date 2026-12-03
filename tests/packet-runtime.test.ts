import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDatabase } from './database';
const state = vi.hoisted(() => ({ db: undefined as PGlite | undefined }));
vi.mock('../apps/api/src/db.js', () => ({
  query: async (sql: string, params: unknown[] = []) => {
    if (!state.db) throw Error('Disposable database unavailable');
    return state.db.query(sql, params);
  },
}));
beforeAll(async () => {
  state.db = await createDatabase();
  await state.db.exec(`
    INSERT INTO customers(name,type_id) VALUES('Fictional preview applicant',1);
    CREATE ROLE preview_runtime NOLOGIN;
    GRANT USAGE ON SCHEMA app TO preview_runtime;
    GRANT SELECT ON ALL TABLES IN SCHEMA app TO preview_runtime;
    GRANT UPDATE ON app.customers,app.shops,app.business_profile,app.floors,app.customer_types TO preview_runtime;
  `);
});
afterAll(async () => {
  await state.db?.close();
});

it('reads application readiness with runtime privileges and keeps terms history read-only', async () => {
  const { newSaleReadiness } = await import('../apps/api/src/modules/documents/packets');
  const db = state.db!;
  await db.exec('BEGIN;SET LOCAL ROLE preview_runtime;SET LOCAL search_path=app,pg_catalog;');
  try {
    const result = await newSaleReadiness(1, 1, { place: 'Karachi' });
    expect(result.identity).toBeTruthy();
    expect(Array.isArray(result.checklist.missing)).toBe(true);
    const permissions = (
      await db.query<{ allowed: boolean }>(
        "SELECT has_table_privilege(current_user,'app.terms_versions','UPDATE') allowed",
      )
    ).rows[0];
    expect(permissions.allowed).toBe(false);
    await expect(db.exec("UPDATE terms_versions SET body='Unauthorized change'")).rejects.toThrow(
      /permission denied/,
    );
  } finally {
    await db.exec('ROLLBACK');
  }
});
