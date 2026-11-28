const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, cleanup, day, pool } = require('./helpers');

let ctx;
before(async () => { await cleanup(); ctx = await start(); });
after(async () => { await cleanup(); ctx.server.close(); await pool.end(); });

test('login and permissions', async () => {
  const { call } = ctx;
  assert.equal((await call('POST', '/auth/login', { email: 'imran@example.com', password: 'wrong' })).status, 401);
  assert.equal((await call('GET', '/floors')).status, 401);
  assert.equal((await call('PUT', '/settings/grace_days', { value: 10 }, 'officer')).status, 403);
  assert.equal((await call('POST', '/receipts', { sale_id: 1, amount: 1000, mode: 'cash' }, 'officer')).status, 403);
});

test('setup: floors, customer types (max 3) and bulk shops', async () => {
  const { call } = ctx;
  const floors = (await call('GET', '/floors', null, 'manager')).body;
  assert.deepEqual(floors.map((f) => f.name), ['Basement', 'Ground', '1st Floor', '2nd Floor', '3rd Floor', '4th Floor', '5th Floor']);
  const types = (await call('GET', '/customer-types', null, 'manager')).body;
  assert.equal(types.length, 3);
  const fourth = await call('POST', '/customer-types', { name: 'Fourth' }, 'manager');
  assert.equal(fourth.status, 400);
  assert.match(fourth.body.error, /maximum of 3/);
  // a type can be edited and its override cleared
  const edited = await call('PATCH', `/customer-types/${types[1].id}`, { grace_days: 30, late_fee_pct_month: null }, 'manager');
  assert.equal(edited.body.grace_days, 30);
  const bulk = await call('POST', '/shops/bulk', { floor_id: floors[0].id, start: 90, count: 3, area_sqft: 300, rate_per_sqft: 15000 }, 'manager');
  assert.equal(bulk.status, 201);
  assert.deepEqual(bulk.body.shops.map((s) => s.shop_no), ['B-90', 'B-91', 'B-92']);
  assert.equal((await call('POST', '/shops/bulk', { floor_id: floors[0].id, start: 90, count: 1, area_sqft: 300, rate_per_sqft: 15000 }, 'manager')).status, 409);
  assert.equal((await call('PUT', '/settings/grace_days', { value: 15 }, 'manager')).status, 200);
});

test('sale, receipt, recovery statuses, alerts and reminders', async () => {
  const { call, ids } = ctx;
  const shops = (await call('GET', '/shops?status=available', null, 'officer')).body;
  const shop = (no) => shops.find((s) => s.shop_no === no).id;

  // customer with validation
  assert.equal((await call('POST', '/customers', { name: 'Bad', type_id: 1, cnic: '123' }, 'officer')).status, 400);
  const mk = async (name, cnic, type) => (await call('POST', '/customers', { name, cnic, phone: '03001234567', type_id: type }, 'officer')).body;
  const a = await mk('Overdue Customer', '42101-0000001-1', 1);
  const b = await mk('Pending Customer', '42101-0000002-1', 2);
  const c = await mk('Complete Customer', '42101-0000003-1', 3);
  assert.equal((await call('POST', '/customers', { name: 'Dup', type_id: 1, cnic: '42101-0000001-1' }, 'officer')).status, 409);

  // live preview equals what is saved
  const plan = { shop_id: shop('B-90'), installments: 12, first_due: day(-100), discount_pct: 0 };
  const prev = (await call('POST', '/sales/preview', plan, 'officer')).body;
  assert.equal(prev.net_price, 4500000);
  assert.equal(prev.booking_amount, prev.min_booking);
  assert.equal(prev.schedule.reduce((s, r) => s + r.amount, 0), 4500000);
  assert.equal((await call('POST', '/sales/preview', { ...plan, discount_pct: 8 }, 'officer')).body.needs_approval, true);

  // officers cannot give a big discount; the sale stays with its officer
  assert.equal((await call('POST', '/sales', { ...plan, customer_id: a.id, discount_pct: 8, booking_amount: 450000 }, 'officer')).status, 400);
  const sA = (await call('POST', '/sales', { ...plan, customer_id: a.id, booking_amount: prev.min_booking }, 'officer')).body.sale_id;
  const sB = (await call('POST', '/sales', { shop_id: shop('B-91'), customer_id: b.id, installments: 12, first_due: day(5), booking_amount: 450000, officer_id: ids.officer }, 'manager')).body.sale_id;
  const sC = (await call('POST', '/sales', { shop_id: shop('B-92'), customer_id: c.id, installments: 6, first_due: day(5), booking_amount: 450000 }, 'officer')).body.sale_id;
  assert.ok(sA && sB && sC);
  assert.equal((await call('POST', '/sales', { ...plan, customer_id: b.id, booking_amount: 450000 }, 'officer')).status, 400, 'shop already sold');

  // booking amount is due on the sale date, so backdate it as real life would, then pay
  const { q } = require('../src/db');
  await q("UPDATE installments SET due_date = current_date - 130 WHERE sale_id = $1 AND seq = 0", [sA]);
  assert.equal((await call('POST', '/receipts', { sale_id: sA, amount: prev.min_booking, mode: 'bank' }, 'accounts')).status, 201);
  assert.equal((await call('POST', '/receipts', { sale_id: sB, amount: 450000, mode: 'cash' }, 'accounts')).status, 201);

  // receipt preview shows fees first and the same totals as saving
  await call('POST', '/jobs/nightly', {}, 'manager');
  const rp = (await call('POST', '/receipts/preview', { sale_id: sA, amount: 600000 }, 'accounts')).body;
  assert.equal(rp.lines[0].kind, 'late fee');
  assert.equal(rp.applied, 600000);
  assert.equal(rp.advance, 0);

  // cheque is held until cleared
  const chq = (await call('POST', '/receipts', { sale_id: sC, amount: 100000, mode: 'cheque', cheque_no: 'CHQ-7' }, 'accounts')).body.receipt;
  assert.equal(chq.cheque_status, 'received');
  assert.equal((await call('POST', `/receipts/${chq.id}/clear`, null, 'accounts')).status, 200);
  // pay the complete customer in full
  const full = (await call('GET', `/sales/${sC}`, null, 'manager')).body.sale;
  const done = await call('POST', '/receipts', { sale_id: sC, amount: full.balance + full.fee_due, mode: 'bank' }, 'accounts');
  assert.equal(done.body.sale_status.status, 'complete');

  // three statuses on the dashboard
  const list = (await call('GET', '/recovery/customers', null, 'manager')).body;
  const st = Object.fromEntries(list.map((r) => [r.customer, r.status]));
  assert.deepEqual(st, { 'Overdue Customer': 'overdue', 'Pending Customer': 'pending', 'Complete Customer': 'complete' });
  const dash = (await call('GET', '/recovery/dashboard', null, 'manager')).body;
  for (const s of ['overdue', 'pending', 'complete']) assert.equal(dash.by_status[s].count, 1, s);
  assert.ok(dash.by_floor.every((f) => f.complete + f.pending + f.overdue >= 1));
  assert.equal((await call('GET', '/recovery/customers?status=overdue', null, 'manager')).body.length, 1);
  assert.equal((await call('GET', `/recovery/dashboard?type_id=${b.type_id}`, null, 'manager')).body.totals.sales, 1, 'filter by customer type');

  // alerts in the three groups, with an overdue entry marked by severity
  const al = (await call('GET', '/recovery/alerts', null, 'manager')).body;
  assert.ok(al.overdue.total >= 1 && al.pending.total >= 1 && al.complete.total === 1);
  assert.ok(['low', 'medium', 'high'].includes(al.overdue.items[0].severity));

  // another officer sees nothing of these customers; detail is protected too
  const farah = (await call('POST', '/auth/login', { email: 'farah@example.com', password: 'officer123' })).body.token;
  ctx.tokens.farah = farah;
  assert.equal((await call('GET', '/recovery/customers', null, 'farah')).body.length, 0);
  assert.equal((await call('GET', `/sales/${sA}`, null, 'farah')).status, 403);

  // follow-up with promise, manual reminder (once per day per channel), detail page
  assert.equal((await call('POST', '/followups', { sale_id: sA, channel: 'call', outcome: 'Promised to pay', promise_date: day(3), promise_amount: 200000 }, 'officer')).status, 201);
  assert.equal((await call('POST', '/followups', { sale_id: sA, channel: 'call', outcome: '' }, 'officer')).status, 400);
  assert.equal((await call('POST', `/sales/${sA}/remind`, { channel: 'whatsapp' }, 'officer')).status, 201);
  assert.equal((await call('POST', `/sales/${sA}/remind`, { channel: 'whatsapp' }, 'officer')).status, 409);
  assert.equal((await call('POST', `/sales/${sC}/remind`, { channel: 'sms' }, 'manager')).status, 400, 'nothing unpaid');
  const detail = (await call('GET', `/sales/${sA}`, null, 'officer')).body;
  assert.equal(detail.followups.length, 1);
  assert.equal(detail.reminders.length, 2, 'the nightly job queued SMS and WhatsApp');
  assert.equal(detail.reminders.find((r) => r.channel === 'whatsapp').status, 'sent', 'the manual click sent the queued WhatsApp');
  assert.equal(detail.reminders.find((r) => r.channel === 'sms').status, 'queued');
  assert.equal(detail.schedule.find((i) => i.seq === 1).status, 'overdue');
  const fee = detail.schedule.find((i) => i.fee_id);
  assert.ok(fee && fee.fee_due > 0);
  assert.equal((await call('POST', `/fees/${fee.fee_id}/waive`, { amount: 10, reason: 'Goodwill' }, 'officer')).status, 403);
  assert.equal((await call('POST', `/fees/${fee.fee_id}/waive`, { amount: 10, reason: 'Goodwill' }, 'manager')).status, 200);

  // queued reminders are dispatched
  assert.equal((await call('POST', '/reminders/dispatch', null, 'manager')).status, 200);

  // cancelling frees the shop
  assert.equal((await call('POST', `/sales/${sB}/cancel`, { reason: 'Customer withdrew' }, 'manager')).status, 200);
  assert.ok((await call('GET', '/shops?status=available', null, 'manager')).body.some((s) => s.shop_no === 'B-91'));
});
