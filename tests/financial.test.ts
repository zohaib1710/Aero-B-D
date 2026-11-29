import { describe, it, expect } from 'vitest';
import { createDatabase, sqlFile } from './database';
describe('Disposable PostgreSQL financial compatibility', () => {
  it('serves a bounded page and accurate dashboard for 10,000 synthetic sales', async () => {
    const db = await createDatabase();
    try {
      await db.exec(`INSERT INTO customers(name,type_id) SELECT 'Load customer '||n,1 FROM generate_series(1,10000) n;
      INSERT INTO shops(shop_no,floor_id,area_sqft,rate_per_sqft) SELECT 'LOAD-'||id,1,100,1000 FROM customers;
      INSERT INTO sales(customer_id,shop_id,officer_id,list_price,net_price) SELECT c.id,sh.id,4,100000,100000 FROM customers c JOIN shops sh ON sh.shop_no='LOAD-'||c.id;
      INSERT INTO installments(sale_id,seq,kind,due_date,amount) SELECT id,0,'booking',current_date+5,100000 FROM sales;`);
      const page = await db.query(
        'SELECT * FROM v_sale_status ORDER BY sale_id LIMIT 25 OFFSET 9975',
      );
      expect(page.rows).toHaveLength(25);
      const d = (
        await db.query<{ d: { totals: { sales: number; balance: string } } }>(
          'SELECT api_dashboard() d',
        )
      ).rows[0].d;
      expect(d.totals.sales).toBe(10000);
      expect(d.totals.balance).toBe('1000000000.00');
    } finally {
      await db.close();
    }
  });
  it('runs the original SQL business assertions against both schemas', async () => {
    for (const modern of [false, true]) {
      const db = await createDatabase(modern);
      try {
        await db.exec(await sqlFile('db/05_test.sql'));
      } finally {
        await db.close();
      }
    }
  });
  it('keeps the baseline routines byte-for-byte and tests the approved output differences', async () => {
    const routines = await sqlFile('db/02_procedures.sql');
    expect(await sqlFile('supabase/migrations/202611290001_legacy.sql')).toContain(routines);
    const db = await createDatabase();
    try {
      await db.exec(
        "INSERT INTO customers(name,type_id,email) VALUES('Parity customer',1,'customer@example.test');SELECT fn_create_sale(1,1,4,0,false,450000,12,current_date+5,1);SELECT fn_record_receipt(1,450000,'bank',NULL,current_date,3);",
      );
      const dashboard = (
        await db.query<{
          d: { totals: { balance: unknown }; by_status: Record<string, { amount: unknown }> };
        }>('SELECT api_dashboard() d')
      ).rows[0].d;
      expect(typeof dashboard.totals.balance).toBe('string');
      expect(typeof dashboard.by_status.pending.amount).toBe('string');
      await db.exec('SELECT fn_queue_reminders(current_date+2);');
      const channels = (
        await db.query<{ channel: string; status: string }>(
          'SELECT channel,status FROM reminders ORDER BY channel',
        )
      ).rows;
      expect(channels).toEqual([
        { channel: 'email', status: 'queued' },
        { channel: 'sms', status: 'simulated' },
        { channel: 'whatsapp', status: 'simulated' },
      ]);
      await db.exec('SELECT fn_queue_reminders(current_date+2);');
      expect(
        (await db.query<{ n: number }>('SELECT count(*)::int n FROM reminders')).rows[0].n,
      ).toBe(3);
    } finally {
      await db.close();
    }
  });
  it('attributes audit writes and preserves principal-only completion', async () => {
    const db = await createDatabase();
    try {
      await db.exec(
        "SET app.actor_id='4';INSERT INTO customers(name,type_id) VALUES('Audit customer',1);SELECT fn_create_sale(1,1,4,0,false,450000,12,current_date-20,1);",
      );
      expect(
        (
          await db.query<{ actor_user_id: number }>(
            "SELECT actor_user_id FROM audit_log WHERE table_name='sales' LIMIT 1",
          )
        ).rows[0].actor_user_id,
      ).toBe(4);
      await db.exec(
        "SELECT fn_record_receipt(1,450000,'bank',NULL,current_date,3);CALL sp_accrue_late_fees();SELECT fn_record_receipt(1,99999999,'bank',NULL,current_date,3);",
      );
      const result = (
        await db.query<{ status: string; unallocated: string }>(
          'SELECT s.status,r.unallocated FROM sales s JOIN receipts r ON r.sale_id=s.id ORDER BY r.id DESC LIMIT 1',
        )
      ).rows[0];
      expect(result.status).toBe('completed');
      expect(Number(result.unallocated)).toBeGreaterThan(0);
    } finally {
      await db.close();
    }
  });
});
