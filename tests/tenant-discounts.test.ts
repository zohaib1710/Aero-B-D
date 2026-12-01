import { describe, expect, it } from 'vitest';
import { createDatabase, createModernSchema } from './database';

describe('approved tenant floor discounts', () => {
  it('stays empty before legacy import and configures the policy after import', async () => {
    const db = await createModernSchema();
    try {
      expect((await db.query('SELECT id FROM floors')).rows).toHaveLength(0);
      await db.exec(`
        INSERT INTO floors(code,name,sort_order) VALUES
          ('B','Basement',0),('LG','Lower Ground',1),('G','Ground',2),
          ('UG','Upper Ground',3),('3','3rd Floor',4);
        INSERT INTO customer_types(name) VALUES ('Tanant');
      `);
      const rows = (
        await db.query<{ floor: string; discount_pct: string }>(
          `SELECT f.name floor,p.discount_pct::text FROM tenant_floor_discounts p
             JOIN floors f ON f.id=p.floor_id ORDER BY f.sort_order`,
        )
      ).rows;
      expect(Object.fromEntries(rows.map((p) => [p.floor, p.discount_pct]))).toEqual({
        Basement: '30.00',
        'Lower Ground': '25.00',
        Ground: '10.00',
        'Upper Ground': '15.00',
        '1st Floor': '20.00',
      });
      expect(
        (
          await db.query(
            "SELECT count(*)::int count FROM shops WHERE floor_id=(SELECT id FROM floors WHERE name='1st Floor')",
          )
        ).rows[0].count,
      ).toBe(0);
      expect(
        (
          await db.query(
            "SELECT name,sort_order FROM floors WHERE name IN ('Upper Ground','1st Floor') ORDER BY sort_order",
          )
        ).rows.map((f) => f.name),
      ).toEqual(['Upper Ground', '1st Floor']);
    } finally {
      await db.close();
    }
  });

  it('installs the floor policy and snapshots exact discounts in new sales', async () => {
    const db = await createDatabase();
    try {
      await db.exec(`
        INSERT INTO floors(code,name,sort_order) VALUES ('LG','Lower Ground',2),('UG','Upper Ground',3);
        UPDATE customer_types SET name='Tanant' WHERE id=3;
        INSERT INTO customers(name,type_id) VALUES ('Tenant policy fixture',3);
      `);
      const policies = (
        await db.query<{ floor: string; discount_pct: string }>(
          `SELECT f.name floor,p.discount_pct::text FROM tenant_floor_discounts p
             JOIN floors f ON f.id=p.floor_id ORDER BY f.sort_order`,
        )
      ).rows;
      expect(Object.fromEntries(policies.map((p) => [p.floor, p.discount_pct]))).toEqual({
        Basement: '30.00',
        'Lower Ground': '25.00',
        Ground: '10.00',
        'Upper Ground': '15.00',
        '1st Floor': '20.00',
      });

      const cases = [
        ['Basement', 75000, 30],
        ['Lower Ground', 125000, 25],
        ['Ground', 200000, 10],
        ['Ground', 300000, 10],
        ['Upper Ground', 150000, 15],
        ['1st Floor', 110000, 20],
      ] as const;
      for (let index = 0; index < cases.length; index++) {
        const [floor, rate, discount] = cases[index];
        const shopNo = `TENANT-${index + 1}`;
        await db.query(
          `INSERT INTO shops(shop_no,floor_id,area_sqft,rate_per_sqft)
           SELECT $1,id,10.25,$2 FROM floors WHERE name=$3`,
          [shopNo, String(rate), floor],
        );
        const shopId = (
          await db.query<{ id: number }>('SELECT id FROM shops WHERE shop_no=$1', [shopNo])
        ).rows[0].id;
        expect(
          (
            await db.query<{ count: number }>('SELECT count(*)::int count FROM shops WHERE id=$1', [
              shopId,
            ])
          ).rows[0].count,
        ).toBe(1);
        const price = (
          await db.query<{ list_price: string; net_price: string; min_booking: string }>(
            'SELECT list_price::text,net_price::text,min_booking::text FROM fn_price($1,$2)',
            [shopId, discount],
          )
        ).rows[0];
        const policyId = (
          await db.query<{ id: number }>(
            `SELECT p.id FROM tenant_floor_discounts p JOIN floors f ON f.id=p.floor_id WHERE f.name=$1`,
            [floor],
          )
        ).rows[0].id;
        const saleId = (
          await db.query<{ sale_id: number }>(
            `SELECT fn_create_sale(1,$1,4,$2,false,$3,2,current_date+30,1,0,NULL,$4) sale_id`,
            [shopId, discount, price.min_booking, policyId],
          )
        ).rows[0].sale_id;
        const saved = (
          await db.query<{
            list_price: string;
            net_price: string;
            discount_pct: string;
            discount_policy_id: number;
            schedule_total: string;
          }>(
            `SELECT s.list_price::text,s.net_price::text,s.discount_pct::text,s.discount_policy_id,
                    (SELECT sum(amount)::text FROM installments WHERE sale_id=s.id) schedule_total
               FROM sales s WHERE s.id=$1`,
            [saleId],
          )
        ).rows[0];
        expect(Number(saved.list_price)).toBe(Number(price.list_price));
        expect(Number(saved.net_price)).toBe(Number(price.net_price));
        expect(saved.discount_pct).toBe(`${discount}.00`);
        expect(saved.discount_policy_id).toBe(policyId);
        expect(Number(saved.schedule_total)).toBe(Number(price.net_price));
      }
      const sourceDate = (
        await db.query<{ source_document_date: string }>(
          'SELECT source_document_date::text FROM tenant_discount_policy_types WHERE type_id=3',
        )
      ).rows[0].source_document_date;
      expect(sourceDate).toBe('2026-08-31');
    } finally {
      await db.close();
    }
  });

  it('rejects unsupported floors and client attempts to change the fixed discount', async () => {
    const db = await createDatabase();
    try {
      await db.exec(`
        INSERT INTO floors(code,name,sort_order) VALUES ('LG','Lower Ground',2),('UG','Upper Ground',3);
        UPDATE customer_types SET name='Tanant' WHERE id=3;
        INSERT INTO customers(name,type_id) VALUES ('Tenant policy fixture',3);
        INSERT INTO shops(shop_no,floor_id,area_sqft,rate_per_sqft)
          SELECT 'TENANT-GROUND',id,10,200000 FROM floors WHERE name='Ground';
        INSERT INTO shops(shop_no,floor_id,area_sqft,rate_per_sqft)
          SELECT 'TENANT-2ND',id,10,100000 FROM floors WHERE name='2nd Floor';
      `);
      const policyId = (
        await db.query<{ id: number }>(
          `SELECT p.id FROM tenant_floor_discounts p JOIN floors f ON f.id=p.floor_id WHERE f.name='Ground'`,
        )
      ).rows[0].id;
      const ground = (
        await db.query<{ id: number }>("SELECT id FROM shops WHERE shop_no='TENANT-GROUND'")
      ).rows[0].id;
      const second = (
        await db.query<{ id: number }>("SELECT id FROM shops WHERE shop_no='TENANT-2ND'")
      ).rows[0].id;
      await expect(
        db.query('SELECT fn_create_sale(1,$1,4,11,true,200000,2,current_date+30,1,0,NULL,$2)', [
          ground,
          policyId,
        ]),
      ).rejects.toThrow('Tenant discount must match');
      await expect(
        db.query('SELECT fn_create_sale(1,$1,4,0,true,100000,2,current_date+30,1,0,NULL,NULL)', [
          second,
        ]),
      ).rejects.toThrow('Tenant sales are not allowed');
    } finally {
      await db.close();
    }
  });
});
