import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { createDatabase } from './database';

const state = vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.ENABLE_JOBS = 'true';
  process.env.ENABLE_EMAIL = 'true';
  process.env.SMTP_HOST = 'smtp.example.test';
  process.env.SMTP_USER = 'test@example.test';
  process.env.SMTP_PASSWORD = 'test-only-password';
  process.env.SMTP_FROM = 'test@example.test';
  process.env.SMTP_MAX_PER_MINUTE = '5';
  process.env.SMTP_MAX_PER_DAY = '100';
  return { db: undefined as PGlite | undefined, send: vi.fn(), queue: Promise.resolve() };
});
vi.mock('../apps/api/src/modules/recovery/mail.js', () => ({ sendEmail: state.send }));
vi.mock('../apps/api/src/db.js', () => ({
  query: async (sql: string, params: unknown[] = []) => {
    const result = await state.db!.query(sql, params);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  },
  transaction: async (_actor: unknown, fn: () => Promise<unknown>) => {
    // PGlite owns one connection. Serialize claim transactions as PostgreSQL's
    // advisory claim lock does; SMTP calls remain outside this lock.
    const previous = state.queue;
    let release!: () => void;
    state.queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  },
}));
let dispatch: typeof import('../apps/api/src/modules/recovery/jobs').dispatch;
beforeAll(async () => {
  state.db = await createDatabase();
  await state.db
    .exec(`INSERT INTO customers(name,type_id,email) VALUES('Delivery fixture',1,'customer@example.test');
    SELECT fn_create_sale(1,1,4,0,false,450000,12,current_date+5,1);`);
  ({ dispatch } = await import('../apps/api/src/modules/recovery/jobs'));
});
beforeEach(async () => {
  state.send.mockReset().mockResolvedValue({ messageId: 'smtp-test-accepted' });
  await state.db!.exec(`DELETE FROM reminders; DELETE FROM mail_rate_slots;
    UPDATE customers SET opt_out=false,email='customer@example.test';
    UPDATE sales SET status='active'; UPDATE installments SET paid_amount=0;
    INSERT INTO reminders(sale_id,installment_id,channel,reminder_date,message)
      SELECT 1,min(id),'email',current_date,'Outdated snapshot' FROM installments WHERE sale_id=1;`);
});
afterAll(async () => {
  await state.db?.close();
});
async function outcome() {
  return (
    await state.db!.query<{ status: string; attempts: number; message: string }>(
      'SELECT status,attempts,message FROM reminders ORDER BY id LIMIT 1',
    )
  ).rows[0];
}
it('overlapping dispatchers send a claimed message only once and refresh its contents', async () => {
  await Promise.all([dispatch(), dispatch()]);
  expect(state.send).toHaveBeenCalledTimes(1);
  expect(state.send.mock.calls[0][0]).toBe('customer@example.test');
  expect(state.send.mock.calls[0][1]).not.toBe('Outdated snapshot');
  expect((await outcome()).status).toBe('sent');
});
it('rechecks opt-out, missing email, cancellation and payment before sending', async () => {
  for (const sql of [
    'UPDATE customers SET opt_out=true',
    'UPDATE customers SET opt_out=false,email=NULL',
    "UPDATE customers SET email='customer@example.test'; UPDATE sales SET status='cancelled'",
    "UPDATE sales SET status='active'; UPDATE installments SET paid_amount=amount",
  ]) {
    await state.db!.exec(sql + "; UPDATE reminders SET status='queued'");
    await dispatch();
    expect((await outcome()).status).toBe('skipped');
  }
  expect(state.send).not.toHaveBeenCalled();
});
it('retries definite temporary rejection, stops after three attempts, and preserves uncertain outcomes', async () => {
  state.send.mockRejectedValue({ responseCode: 451, code: 'EENVELOPE' });
  for (let attempt = 1; attempt <= 3; attempt++) {
    await state.db!.exec("UPDATE reminders SET next_attempt_at=now()-interval '1 minute'");
    await dispatch();
    expect((await outcome()).status).toBe(attempt < 3 ? 'queued' : 'failed');
  }
  await state.db!.exec(
    "UPDATE reminders SET status='queued',next_attempt_at=now()-interval '1 minute'",
  );
  state.send.mockRejectedValue({ code: 'ETIMEDOUT' });
  await dispatch();
  expect((await outcome()).status).toBe('uncertain');
  await dispatch();
  expect(state.send).toHaveBeenCalledTimes(4);
});
it('leaves future messages queued, respects quotas and quarantines abandoned claims', async () => {
  await state.db!.exec('UPDATE reminders SET reminder_date=current_date+1');
  await dispatch();
  expect((await outcome()).status).toBe('queued');
  await state.db!.exec(
    'UPDATE reminders SET reminder_date=current_date; INSERT INTO mail_rate_slots(claimed_at) SELECT now() FROM generate_series(1,5)',
  );
  await dispatch();
  expect((await outcome()).status).toBe('queued');
  await state.db!.exec(
    "UPDATE reminders SET status='processing',claimed_at=now()-interval '6 minutes'",
  );
  await dispatch();
  expect((await outcome()).status).toBe('uncertain');
  expect(state.send).not.toHaveBeenCalled();
});
