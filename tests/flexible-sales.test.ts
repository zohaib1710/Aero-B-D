import { beforeAll, afterAll, beforeEach, afterEach, describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { createDatabase, sqlFile } from './database';
let db: PGlite;
beforeAll(async () => {
  db = await createDatabase();
}, 30000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await db.exec("BEGIN;SET app.actor_id='4';");
});
afterEach(async () => {
  await db.exec('ROLLBACK');
});
const plan = {
  booking_amount: '9000',
  groups: [
    { kind: 'monthly', percentage: 60, count: 12, first_due: '2050-01-31' },
    { kind: 'quarterly', percentage: 20, count: 4, first_due: '2050-03-31' },
    { kind: 'semiannual', percentage: 10, count: 2, first_due: '2050-06-30' },
  ],
  custom: [],
};
async function sale(mode = 'cash', p = plan) {
  const c = (
    await db.query<{ id: number }>(
      "INSERT INTO customers(name,type_id) VALUES('Flexible fixture',1) RETURNING id",
    )
  ).rows[0].id;
  return (
    await db.query<{ id: number }>(
      'SELECT fn_create_flexible_sale($1,1,4,100000,10,$2::jsonb,$3::jsonb) id',
      [c, JSON.stringify(p), JSON.stringify({ mode, reference: 'REF-1' })],
    )
  ).rows[0].id;
}
async function row(s: number) {
  return (
    await db.query<Record<string, any>>(
      'SELECT s.*,v.received,v.balance,v.fee_due FROM sales s JOIN v_sale_status v ON v.sale_id=s.id WHERE s.id=$1',
      [s],
    )
  ).rows[0];
}
async function payment(s: number, amount: string, mode = 'cash', purpose = 'ordinary') {
  return (
    await db.query<{ id: number }>(
      "SELECT fn_receive_payment($1,$2,$3,'REF-2',current_date,3,$4) id",
      [s, amount, mode, purpose],
    )
  ).rows[0].id;
}
describe('versioned financial policies', () => {
  it('resolves all five tenant percentages from IDs and retains the shop current rate', async () => {
    await db.exec(
      "INSERT INTO floors(code,name,sort_order) VALUES('LG','Lower Ground',2),('UG','Upper Ground',3);UPDATE customer_types SET name='Tanant' WHERE id=3;",
    );
    const customer = (
      await db.query<{ id: number }>(
        "INSERT INTO customers(name,type_id) VALUES('Tenant flexible fixture',3) RETURNING id",
      )
    ).rows[0].id;
    for (const [floor, percent] of [
      ['Basement', 30],
      ['Lower Ground', 25],
      ['Ground', 10],
      ['Upper Ground', 15],
      ['1st Floor', 20],
    ] as const) {
      const shop = (
        await db.query<{ id: number }>(
          'INSERT INTO shops(shop_no,floor_id,area_sqft,rate_per_sqft) SELECT $1,id,10.25,300000 FROM floors WHERE name=$2 RETURNING id',
          ['FLEX-' + floor, floor],
        )
      ).rows[0].id;
      const price = (
        await db.query<{ discount_pct: string; net_price: string; list_price: string }>(
          'SELECT * FROM fn_sale_price($1,$2)',
          [customer, shop],
        )
      ).rows[0];
      expect(Number(price.discount_pct)).toBe(percent);
      expect(Number(price.list_price)).toBe(3075000);
      expect(Number(price.net_price)).toBe(Math.round(3075000 * (1 - percent / 100)));
    }
    await db.exec('SAVEPOINT override');
    await expect(
      db.query('SELECT * FROM fn_sale_price($1,1,100000,1)', [customer]),
    ).rejects.toThrow('fixed');
    await db.exec('ROLLBACK TO SAVEPOINT override');
  });
  it('builds mixed groups exactly, clamps month ends, and supports fractional custom amounts', async () => {
    const s = await sale();
    expect((await row(s)).received).toBe('9000.00');
    const rows = (
      await db.query<{ kind: string; due_date: string; amount: string }>(
        'SELECT kind,due_date::text,amount::text FROM installments WHERE sale_id=$1 ORDER BY seq',
        [s],
      )
    ).rows;
    expect(rows).toHaveLength(19);
    expect(rows[2].due_date).toBe('2050-02-28');
    expect(rows[3].due_date).toBe('2050-03-31');
    expect(
      Number(
        (
          await db.query<{ total: string }>(
            'SELECT sum(amount)::text total FROM installments WHERE sale_id=$1',
            [s],
          )
        ).rows[0].total,
      ),
    ).toBe(90000);
    const fractional = await db.query(
      'SELECT seq,kind,due_date::text,amount FROM fn_flexible_schedule(100.01,$1::jsonb)',
      [
        JSON.stringify({
          booking_amount: '0.01',
          groups: [{ kind: 'monthly', amount: '50', count: 3, first_due: '2048-01-31' }],
          custom: [{ due_date: '2048-02-29', amount: '50' }],
        }),
      ],
    );
    expect(fractional.rows).toHaveLength(5);
    expect(fractional.rows[2].due_date).toBe('2048-02-29');
  });
  it('requires non-cash confirmation and confirms exactly once, including MoM', async () => {
    const s = await sale('bank');
    expect((await row(s)).received).toBe('0.00');
    const first = (await db.query<{ id: number }>('SELECT id FROM receipts WHERE sale_id=$1', [s]))
      .rows[0].id;
    await db.query('SELECT fn_confirm_payment($1,3)', [first]);
    expect((await row(s)).received).toBe('9000.00');
    await db.exec('SAVEPOINT invalid');
    await expect(db.query('SELECT fn_confirm_payment($1,3)', [first])).rejects.toThrow(
      'Only pending',
    );
    await db.exec('ROLLBACK TO SAVEPOINT invalid');
    const mom = await payment(s, '1000', 'mom');
    expect((await row(s)).received).toBe('9000.00');
    await db.query('SELECT fn_confirm_payment($1,3)', [mom]);
    expect((await row(s)).received).toBe('10000.00');
    await db.query("SELECT fn_reverse_payment($1,'MoM bounced',true)", [mom]);
    expect((await row(s)).received).toBe('9000.00');
  });
  it('removes minimum booking, permits full booking, and rejects invalid plans atomically', async () => {
    const s = await sale('cash', { booking_amount: '90000', groups: [], custom: [] });
    expect((await row(s)).status).toBe('completed');
    expect((await db.query('SELECT * FROM installments WHERE sale_id=$1', [s])).rows).toHaveLength(
      1,
    );
    await db.exec('SAVEPOINT bad_plan');
    await expect(
      db.query('SELECT * FROM fn_flexible_schedule(100,$1::jsonb)', [
        JSON.stringify({ booking_amount: '1', groups: [] }),
      ]),
    ).rejects.toThrow('exactly');
    await db.exec('ROLLBACK TO SAVEPOINT bad_plan');
  });
  it('revisions retain paid allocation targets and immutable versions', async () => {
    const s = await sale();
    const initial = await row(s);
    const ids = (
      await db.query(
        'SELECT installment_id FROM receipt_allocations a JOIN receipts r ON r.id=a.receipt_id WHERE sale_id=$1',
        [s],
      )
    ).rows;
    const revised = {
      booking_amount: '0',
      groups: [{ kind: 'monthly', amount: '99000', count: 11, first_due: '2050-02-01' }],
    };
    await db.query(
      "SELECT fn_apply_revision($1,$2,120000,10,$3::jsonb,false,'Agreed new base price')",
      [s, initial.revision, JSON.stringify(revised)],
    );
    expect((await row(s)).net_price).toBe('108000.00');
    expect((await row(s)).received).toBe('9000.00');
    expect(
      (
        await db.query(
          'SELECT installment_id FROM receipt_allocations a JOIN receipts r ON r.id=a.receipt_id WHERE sale_id=$1',
          [s],
        )
      ).rows,
    ).toEqual(ids);
    expect((await db.query('SELECT * FROM sale_versions WHERE sale_id=$1', [s])).rows).toHaveLength(
      2,
    );
    await db.exec('SAVEPOINT stale');
    await expect(
      db.query("SELECT fn_apply_revision($1,1,120000,10,$2::jsonb,false,'Stale request')", [
        s,
        JSON.stringify(revised),
      ]),
    ).rejects.toThrow('refresh');
    await db.exec('ROLLBACK TO SAVEPOINT stale');
    await db.exec('SAVEPOINT immutable');
    await expect(
      db.query("UPDATE sale_versions SET reason='tampered' WHERE sale_id=$1", [s]),
    ).rejects.toThrow('cannot be edited');
    await db.exec('ROLLBACK TO SAVEPOINT immutable');
  });
  it('reduces all future amounts proportionally for extra payments and restores debt on reversal', async () => {
    const s = await sale();
    const before = (
      await db.query<{ due_date: string; amount: string }>(
        'SELECT due_date::text,amount::text FROM installments WHERE sale_id=$1 AND seq>0 ORDER BY seq',
        [s],
      )
    ).rows;
    const r = await payment(s, '8100', 'cash', 'extra');
    expect((await row(s)).received).toBe('17100.00');
    expect((await row(s)).balance).toBe('72900.00');
    const after = (
      await db.query<{ due_date: string; amount: string }>(
        "SELECT due_date::text,amount::text FROM installments WHERE sale_id=$1 AND kind<>'extra' AND seq>0 ORDER BY seq",
        [s],
      )
    ).rows;
    expect(after.map((x) => x.due_date)).toEqual(before.map((x) => x.due_date));
    expect(Number(after[0].amount)).toBeCloseTo(Number(before[0].amount) * 0.9, 2);
    await db.query("SELECT fn_reverse_payment($1,'Returned extra payment')", [r]);
    expect((await row(s)).balance).toBe('81000.00');
    expect((await row(s)).received).toBe('9000.00');
    expect(
      Number(
        (
          await db.query<{ total: string }>(
            'SELECT sum(amount)::text total FROM installments WHERE sale_id=$1',
            [s],
          )
        ).rows[0].total,
      ),
    ).toBe(90000);
  });
  it('protects due obligations, accrued fees and paid price floor', async () => {
    const s = await sale();
    await db.query('UPDATE installments SET due_date=current_date-40 WHERE sale_id=$1 AND seq=1', [
      s,
    ]);
    await db.exec('CALL sp_accrue_late_fees()');
    const old = await row(s);
    const protectedAmount = (
      await db.query<{ n: string }>(
        'SELECT sum(amount-paid_amount)::text n FROM installments WHERE sale_id=$1 AND due_date<=current_date',
        [s],
      )
    ).rows[0].n;
    const target = Number(old.net_price) - Number(old.received) - Number(protectedAmount);
    const draft = {
      groups: [{ kind: 'monthly', amount: String(target), count: 10, first_due: '2050-01-01' }],
    };
    await db.query(
      "SELECT fn_apply_revision($1,$2,100000,10,$3::jsonb,false,'Reschedule future amounts')",
      [s, old.revision, JSON.stringify(draft)],
    );
    expect((await row(s)).fee_due).toBe(old.fee_due);
    await db.exec('SAVEPOINT officer');
    await expect(
      db.query("SELECT fn_apply_revision($1,$2,100000,10,$3::jsonb,true,'Move overdue')", [
        s,
        old.revision + 1,
        JSON.stringify(draft),
      ]),
    ).rejects.toThrow('Only an admin');
    await db.exec('ROLLBACK TO SAVEPOINT officer');
    await db.exec('SAVEPOINT cheap');
    await expect(
      db.query('SELECT fn_revision_preview($1,100,10,$2::jsonb)', [s, JSON.stringify(draft)]),
    ).rejects.toThrow('less than');
    await db.exec('ROLLBACK TO SAVEPOINT cheap');
  });
  it('counts booked and paid floor stock without duplicate historical sales', async () => {
    await sale();
    const floors = (
      await db.query<{ sold: number; booked: number; fully_paid: number; total: number }>(
        'SELECT * FROM v_floor_sales WHERE floor_id=1',
      )
    ).rows[0];
    expect(floors.sold).toBe(1);
    expect(floors.booked).toBe(1);
  });
  it('requires a new date when reversing an extra payment after full settlement', async () => {
    const s = await sale(),
      r = await payment(s, '81000', 'cash', 'extra');
    expect((await row(s)).status).toBe('completed');
    await db.exec('SAVEPOINT missing_dates');
    await expect(
      db.query("SELECT fn_reverse_payment($1,'Return settled extra')", [r]),
    ).rejects.toThrow('Choose new future dates');
    await db.exec('ROLLBACK TO SAVEPOINT missing_dates');
    await db.query("SELECT fn_reverse_payment($1,'Return settled extra',false,$2::jsonb)", [
      r,
      JSON.stringify([{ due_date: '2051-01-01', amount: '81000' }]),
    ]);
    expect((await row(s)).balance).toBe('81000.00');
    expect((await row(s)).status).toBe('active');
  });
  it('preserves current-plan debt when reversing a payment allocated before a later revision', async () => {
    const s = await sale(),
      r = await payment(s, '4500');
    const current = await row(s);
    await db.query(
      "SELECT fn_apply_revision($1,$2,100000,10,$3::jsonb,false,'Replace future dates')",
      [
        s,
        current.revision,
        JSON.stringify({
          groups: [{ kind: 'monthly', amount: '76500', count: 10, first_due: '2051-01-01' }],
        }),
      ],
    );
    await db.query("SELECT fn_reverse_payment($1,'Reverse older ordinary payment')", [r]);
    expect((await row(s)).received).toBe('9000.00');
    expect((await row(s)).balance).toBe('81000.00');
  });
  it('applies fees first and does not redistribute the schedule for ordinary payments', async () => {
    const s = await sale();
    await db.query('UPDATE installments SET due_date=current_date-40 WHERE sale_id=$1 AND seq=1', [
      s,
    ]);
    await db.exec('CALL sp_accrue_late_fees()');
    const fees = Number((await row(s)).fee_due);
    expect(fees).toBeGreaterThan(0);
    const before = (
      await db.query('SELECT id,amount FROM installments WHERE sale_id=$1 ORDER BY id', [s])
    ).rows;
    const r = await payment(s, String(fees + 100));
    expect((await row(s)).fee_due).toBe('0.00');
    expect(
      (await db.query('SELECT id,amount FROM installments WHERE sale_id=$1 ORDER BY id', [s])).rows,
    ).toEqual(before);
    expect(
      (
        await db.query<{ amount: string }>(
          'SELECT amount::text FROM receipt_allocations WHERE receipt_id=$1 AND fee_id IS NOT NULL',
          [r],
        )
      ).rows[0].amount,
    ).toBe(fees.toFixed(2));
  });
  it('keeps pending payments from fulfilling promises', async () => {
    const s = await sale('bank');
    await db.query(
      "INSERT INTO followups(sale_id,officer_id,channel,outcome,promise_date,promise_amount,promise_status,created_at) VALUES($1,4,'call','Promised booking',current_date-1,9000,'open',current_date-2)",
      [s],
    );
    await db.exec('CALL sp_evaluate_promises()');
    expect(
      (await db.query('SELECT promise_status FROM followups WHERE sale_id=$1', [s])).rows[0]
        .promise_status,
    ).toBe('broken');
  });
  it('can confirm a pending payment after another payment settles the sale, retaining excess as advance', async () => {
    const s = await sale(),
      pending = await payment(s, '1000', 'bank', 'extra');
    await payment(s, '81000');
    expect((await row(s)).status).toBe('completed');
    await db.query('SELECT fn_confirm_payment($1,3)', [pending]);
    expect((await row(s)).balance).toBe('0.00');
    expect(
      (
        await db.query<{ unallocated: string }>(
          'SELECT unallocated::text FROM receipts WHERE id=$1',
          [pending],
        )
      ).rows[0].unallocated,
    ).toBe('1000.00');
  });
});

it('rehearses conversion on a populated pre-update database and reconciles all financial columns', async () => {
  const fixture = await createDatabase(true, '202611300002_tenant_discounts.sql');
  try {
    await fixture.exec(
      "INSERT INTO customers(name,type_id) VALUES('Conversion fixture',1);SELECT fn_create_sale(1,1,4,0,false,450000,12,current_date-40,1);SELECT fn_record_receipt(1,450000,'bank',NULL,current_date,3);SELECT fn_record_receipt(1,10000,'cheque','PENDING',current_date,3);CALL sp_accrue_late_fees();",
    );
    const tables = ['sales', 'installments', 'receipts', 'receipt_allocations', 'late_fees'];
    const before: Record<string, unknown> = {},
      fields: Record<string, string> = {};
    for (const t of tables) {
      fields[t] = (
        await fixture.query<{ column_name: string }>(
          "SELECT column_name FROM information_schema.columns WHERE table_schema='app' AND table_name=$1 ORDER BY ordinal_position",
          [t],
        )
      ).rows
        .map((c) => '"' + c.column_name + '"')
        .join(',');
      before[t] = (
        await fixture.query(
          'SELECT row_to_json(r) FROM (SELECT ' + fields[t] + ' FROM ' + t + ' ORDER BY id) r',
        )
      ).rows;
    }
    await fixture.exec(await sqlFile('supabase/migrations/202612010001_flexible_sales.sql'));
    for (const t of tables)
      expect(
        (
          await fixture.query(
            'SELECT row_to_json(r) FROM (SELECT ' + fields[t] + ' FROM ' + t + ' ORDER BY id) r',
          )
        ).rows,
      ).toEqual(before[t]);
    expect((await fixture.query('SELECT * FROM sale_versions')).rows).toHaveLength(1);
    expect(
      (await fixture.query('SELECT confirmation_status FROM receipts ORDER BY id')).rows,
    ).toEqual([{ confirmation_status: 'confirmed' }, { confirmation_status: 'pending' }]);
  } finally {
    await fixture.close();
  }
}, 30000);
