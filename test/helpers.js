// Shared by the API and UI tests. Run them on a DEVELOPMENT database that has the schema and seed loaded
// but NOT the demo data: cleanup wipes all sales, customers and extra shops.
require('dotenv').config();
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const app = require('../src/app');
const { pool, q } = require('../src/db');

const day = (offset) => { const d = new Date(Date.now() + offset * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

async function start() {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const tokens = {}, ids = {};
  const call = async (method, path, body, who) => {
    const res = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: 'Bearer ' + tokens[who] } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  for (const [who, email, pw] of [['officer', 'imran@example.com', 'officer123'], ['manager', 'manager@example.com', 'manager123'], ['accounts', 'accounts@example.com', 'accounts123']]) {
    const r = await call('POST', '/auth/login', { email, password: pw });
    if (r.status !== 200) throw new Error('login failed for ' + who);
    tokens[who] = r.body.token; ids[who] = r.body.user.id;
  }
  return { server, base, call, tokens, ids };
}

const cleanup = () => q(`TRUNCATE receipt_allocations, receipts, followups, reminders, late_fees, installments, sales, customers, audit_log RESTART IDENTITY CASCADE;
  DELETE FROM shops WHERE shop_no IN ('B-90','B-91','B-92');
  UPDATE shops SET status = 'available'`);

module.exports = { start, cleanup, day, pool, q };
