const cron = require('node-cron');
const { q } = require('./db');
const { send } = require('./services/messaging');

// Accrue late fees, judge promises and queue reminders (stored procedure sp_nightly_job)
async function runNightly(asof) {
  await q('CALL sp_nightly_job($1::date)', [asof || new Date().toISOString().slice(0, 10)]);
  return (await q("SELECT count(*)::int AS queued FROM reminders WHERE status = 'queued'")).rows[0];
}

// Send queued reminders (run in the daytime so customers are not messaged at night)
async function dispatchQueued(limit = 200) {
  const { rows } = await q(
    `SELECT r.id, r.channel, r.message, c.phone, c.whatsapp FROM reminders r
       JOIN sales s ON s.id = r.sale_id JOIN customers c ON c.id = s.customer_id
      WHERE r.status = 'queued' AND NOT c.opt_out ORDER BY r.id LIMIT $1`, [limit]);
  let sent = 0, failed = 0;
  for (const r of rows) {
    try {
      await send(r.channel, r.channel === 'whatsapp' ? r.whatsapp : r.phone, r.message);
      await q("UPDATE reminders SET status = 'sent', sent_at = now() WHERE id = $1", [r.id]);
      sent++;
    } catch (e) {
      await q("UPDATE reminders SET status = 'failed', error = $2 WHERE id = $1", [r.id, e.message]);
      failed++;
    }
  }
  return { sent, failed };
}

function startCron() {
  cron.schedule('0 2 * * *', () => runNightly().catch(console.error));
  cron.schedule('0 10 * * *', () => dispatchQueued().catch(console.error));
}

module.exports = { runNightly, dispatchQueued, startCron };
