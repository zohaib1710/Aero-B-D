import { it, expect } from 'vitest';
import { createDatabase, sqlFile } from './database';
it('publishes customer-ready terms without changing earlier versions or business clauses', async () => {
  const db = await createDatabase(true, '202612010003_staged_sales.sql');
  try {
    const previous = (await db.query<any>('SELECT * FROM terms_versions ORDER BY id')).rows;
    await db.exec(await sqlFile('supabase/migrations/202612010004_customer_terms.sql'));
    const all = (await db.query<any>('SELECT * FROM terms_versions ORDER BY id')).rows;
    expect(all.slice(0, -1)).toEqual(previous);
    const current = all.at(-1);
    expect(current.published).toBe(true);
    expect(current.review_flags).toBe('');
    expect(current.body + ' ' + current.notes).not.toMatch(
      /REVIEW|Draft transcription|source image|supplied photos|not implemented|\r/,
    );
    expect(current.body.trim()).toBe(
      (await sqlFile('docs/TERMS-AND-CONDITIONS.txt')).replace(/\r\n/g, '\n').trim(),
    );
    expect(current.notes.trim()).toBe(
      (await sqlFile('docs/PAYMENT-SCHEDULE-NOTES.txt')).replace(/\r\n/g, '\n').trim(),
    );
    expect(current.notes.split('\n')).toHaveLength(7);
    expect(current.body).toContain('28. I/We confirm');
    expect(current.notes).toContain('10% discount on full cash payment.');
  } finally {
    await db.close();
  }
});
