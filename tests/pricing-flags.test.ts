import { it, expect } from 'vitest';
import { createDatabase } from './database';
import { sqlFile } from './database';
import { shopSchema } from '../packages/contracts/src/index';

it('turns blank shop flags into No and prices corners from the one shared percentage', async () => {
  const db = await createDatabase(true, '202612040001_special_sales.sql');
  const rows = async (sql: string) => (await db.query<any>(sql)).rows;
  try {
    await db.exec(
      "SET search_path=app,pg_catalog;UPDATE shops SET area_sqft=10,rate_per_sqft=100000,is_corner=NULL,is_road_facing=NULL;INSERT INTO customers(name,type_id) VALUES('Flag fixture',1)",
    );
    const quote = async () =>
      (await rows('SELECT fn_quote_sale((SELECT max(id) FROM customers),1,10,0) q'))[0].q;
    const before = Number((await quote()).net_price);
    await db.exec(await sqlFile('supabase/migrations/202612040002_pricing_flags.sql'));
    expect(
      await rows('SELECT 1 FROM shops WHERE is_corner IS NOT FALSE OR is_road_facing IS NOT FALSE'),
    ).toEqual([]);
    expect(Number((await quote()).net_price)).toBe(before);
    await db.exec('UPDATE shops SET is_corner=true,corner_premium_pct=50 WHERE id=1');
    expect(Number((await quote()).corner_premium_amount)).toBe(100000);
    await db.exec('UPDATE document_pricing_settings SET corner_premium_pct=7.5');
    expect(Number((await quote()).corner_premium_amount)).toBe(75000);
  } finally {
    await db.close();
  }
}, 60000);

it('accepts only Yes or No for the shop flags', () => {
  const shop = { shop_no: 'B-01', floor_id: 1, area_sqft: '10', rate_per_sqft: '100' };
  expect(shopSchema.parse({ ...shop, is_corner: 'true', is_road_facing: 'false' })).toMatchObject({
    is_corner: true,
    is_road_facing: false,
  });
  expect(shopSchema.safeParse({ ...shop, is_corner: 'maybe' }).success).toBe(false);
});
