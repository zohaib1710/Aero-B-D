import { expect, it } from 'vitest';
import { createDatabase } from './database';
// These helpers only receive disposable database clients; no configured URLs.
import { inspect, legacyColumns } from '../scripts/database.mjs';

it('reconciles legacy projections and detects changed records even when financial totals match', async () => {
  const source = await createDatabase(false);
  const target = await createDatabase();
  try {
    for (const db of [source, target]) {
      await db.exec(`INSERT INTO customers(name,type_id) VALUES('Migration fixture',1);
        UPDATE customers SET created_at='2026-01-01T00:00:00.123456Z';
        SELECT fn_create_sale(1,1,4,0,false,450000,12,current_date+5,1);`);
    }
    const fields = await legacyColumns(source);
    const baseline = await inspect(source, 'public', fields);
    const migrated = await inspect(target, 'app', fields);
    expect(migrated.customers).toEqual(baseline.customers);
    expect(migrated.installments).toEqual(baseline.installments);
    expect(migrated.sales).toEqual(baseline.sales);
    await target.exec(`UPDATE installments SET amount=amount+1 WHERE sale_id=1 AND seq=1;
      UPDATE installments SET amount=amount-1 WHERE sale_id=1 AND seq=2;`);
    const changed = await inspect(target, 'app', fields);
    expect(changed.installments.amount).toBe(baseline.installments.amount);
    expect(changed.installments.count).toBe(baseline.installments.count);
    expect(changed.installments.digest).not.toBe(baseline.installments.digest);
  } finally {
    await source.close();
    await target.close();
  }
});
