import { randomUUID } from 'node:crypto';
import { business, businessDate, type Business } from '@aero-group/contracts';
import { config } from '../../config.js';
import { query, transaction } from '../../db.js';
import { HttpError, logger } from '../../http.js';
import { sendEmail } from './mail.js';
export async function runNightly(asof = businessDate()) {
  if (config.ENABLE_JOBS !== 'true')
    throw new HttpError(
      503,
      'JOBS_DISABLED',
      'Automatic processing is turned off. Contact your administrator.',
    );
  try {
    return await transaction(null, async () => {
      await query("SET LOCAL statement_timeout='90s'");
      return (await query('SELECT run_nightly($1::date) result', [asof])).rows[0].result;
    });
  } catch (error) {
    await query(
      "INSERT INTO app.job_runs(kind,finished_at,error) VALUES('nightly',now(),'Nightly transaction failed; inspect request logs')",
    ).catch(() => {});
    throw error;
  }
}
export async function dispatch() {
  if (config.ENABLE_JOBS !== 'true' || config.ENABLE_EMAIL !== 'true')
    throw new HttpError(
      503,
      'DELIVERY_DISABLED',
      'Email sending is turned off. Contact your administrator.',
    );
  if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASSWORD || !config.SMTP_FROM)
    throw new HttpError(
      503,
      'SMTP_NOT_CONFIGURED',
      'Email is not set up yet. Contact your administrator.',
    );
  const run = (await query("INSERT INTO app.job_runs(kind) VALUES('dispatch') RETURNING id"))
    .rows[0].id;
  let sent = 0,
    failed = 0,
    skipped = 0;
  const deadline = Date.now() + 45000;
  try {
    await query(
      "UPDATE app.reminders SET status='uncertain',error='Worker stopped after claim; review before retrying' WHERE status='processing' AND claimed_at<now()-interval '5 minutes'",
    );
    while (Date.now() < deadline) {
      const claim = randomUUID();
      const row = await transaction<
        | { skipped: true }
        | { skipped: false; id: number; email: string; message: string; claim: string }
        | null
      >(null, async () => {
        await query('SELECT pg_advisory_xact_lock(16004)');
        const limits = (
          await query(
            "SELECT count(*) FILTER(WHERE claimed_at>now()-interval '1 minute')::int minute_count,count(*)::int day_count FROM mail_rate_slots WHERE claimed_at>now()-interval '24 hours'",
          )
        ).rows[0];
        if (
          limits.minute_count >= config.SMTP_MAX_PER_MINUTE ||
          limits.day_count >= config.SMTP_MAX_PER_DAY
        )
          return null;
        const r = (
          await query(
            "SELECT r.id,r.sale_id,r.installment_id,fn_reminder_message(i.id) message,c.email,c.opt_out,s.status sale_status,i.paid_amount>=i.amount paid FROM reminders r JOIN sales s ON s.id=r.sale_id JOIN customers c ON c.id=s.customer_id JOIN installments i ON i.id=r.installment_id WHERE r.channel='email' AND r.status='queued' AND r.next_attempt_at<=now() AND r.reminder_date<=(now() AT TIME ZONE 'Asia/Karachi')::date ORDER BY r.id FOR UPDATE OF r SKIP LOCKED LIMIT 1",
          )
        ).rows[0];
        if (!r) return null;
        if (r.opt_out || !r.email || r.sale_status !== 'active' || r.paid) {
          await query(
            "UPDATE reminders SET status='skipped',error='No longer eligible for delivery' WHERE id=$1",
            [r.id],
          );
          return { skipped: true };
        }
        await query('INSERT INTO mail_rate_slots DEFAULT VALUES');
        await query(
          "UPDATE reminders SET status='processing',claimed_at=now(),claim_id=$2,recipient=$3,message=$4,attempts=attempts+1 WHERE id=$1",
          [r.id, claim, r.email, r.message],
        );
        return { skipped: false, id: r.id, email: r.email, message: r.message, claim };
      });
      if (!row) break;
      if (row.skipped) {
        skipped++;
        continue;
      }
      try {
        const profile = {
          ...business,
          ...(await query('SELECT * FROM app.business_profile WHERE id')).rows[0],
        } as Business;
        const result = await sendEmail(row.email, row.message, profile);
        await query(
          "UPDATE app.reminders SET status='sent',sent_at=now(),provider_id=$3,error=NULL WHERE id=$1 AND claim_id=$2",
          [row.id, row.claim, result.messageId],
        );
        sent++;
      } catch (error) {
        const e = error as { responseCode?: number; code?: string };
        const definitelyRejected = !!e.responseCode;
        const transient = definitelyRejected && e.responseCode! >= 400 && e.responseCode! < 500;
        await query(
          "UPDATE app.reminders SET status=CASE WHEN $3 AND attempts<3 THEN 'queued' WHEN $4 THEN 'failed' ELSE 'uncertain' END,next_attempt_at=now()+interval '15 minutes',error=$5 WHERE id=$1 AND claim_id=$2",
          [row.id, row.claim, transient, definitelyRejected, e.code || 'SMTP_UNCERTAIN'],
        );
        failed++;
      }
    }
    const result = { sent, failed, skipped };
    await query('UPDATE app.job_runs SET finished_at=now(),result=$2::jsonb WHERE id=$1', [
      run,
      JSON.stringify(result),
    ]);
    return result;
  } catch (e) {
    await query(
      "UPDATE app.job_runs SET finished_at=now(),error='Dispatch failed; inspect request logs' WHERE id=$1",
      [run],
    );
    logger.error({ job: run }, 'Dispatch failed');
    throw e;
  }
}
