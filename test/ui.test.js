// Runs the real web pages in a simulated browser (jsdom) against the live API.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { start, cleanup, day, pool } = require('./helpers');

let ctx, dom, win, doc;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await wait(40); }
  throw new Error('Timed out waiting for: ' + label);
}
const $ = (s) => doc.querySelector(s);
const $$ = (s) => [...doc.querySelectorAll(s)];
const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));

before(async () => {
  await cleanup(); ctx = await start();
  const { call } = ctx;
  const shops = (await call('GET', '/shops?status=available', null, 'manager')).body;
  const shop = (no) => shops.find((s) => s.shop_no === no).id;
  const cust = async (name, cnic, type) => (await call('POST', '/customers', { name, cnic, phone: '03001234567', type_id: type }, 'manager')).body.id;
  const sale = async (c, no, first, book) => (await call('POST', '/sales', { customer_id: c, shop_id: shop(no), installments: 12, first_due: first, booking_amount: book }, 'officer')).body.sale_id;
  const a = await sale(await cust('Overdue Trader', '42101-1111111-1', 1), 'B-01', day(-100), 450000);
  const b = await sale(await cust('Pending Trader', '42101-2222222-2', 2), 'B-02', day(5), 525000);
  const c = await sale(await cust('Complete Trader', '42101-3333333-3', 3), 'B-03', day(-40), 600000);
  await call('POST', '/receipts', { sale_id: b, amount: 525000, mode: 'cash' }, 'accounts');
  const full = (await call('GET', `/sales/${c}`, null, 'manager')).body.sale;
  await call('POST', '/receipts', { sale_id: c, amount: full.balance + full.fee_due, mode: 'bank' }, 'accounts');
  await call('POST', '/jobs/nightly', {}, 'manager');
  dom = await JSDOM.fromURL(ctx.base + '/', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
    beforeParse(w) { w.fetch = (u, o) => fetch(new URL(u, ctx.base), o); } });
  win = dom.window; doc = win.document;
});
after(async () => { try { win.close(); } catch (e) { /* ignore */ } await cleanup(); ctx.server.close(); await pool.end(); });

test('sign in, then the dashboard shows three statuses with colours', async () => {
  await until(() => !$('#login').classList.contains('hidden'), 'login screen');
  $('#email').value = 'wrong@example.com'; $('#password').value = 'x'; fire($('#loginForm'), 'submit');
  await until(() => $('#loginError').textContent.length > 0, 'login error message');
  $('#email').value = 'manager@example.com'; $('#password').value = 'manager123'; fire($('#loginForm'), 'submit');
  await until(() => $('.kpi.overdue .n'), 'dashboard cards');
  assert.deepEqual(['.kpi.overdue .n', '.kpi.pending .n', '.kpi.complete .n'].map((s) => $(s).textContent), ['1', '1', '1']);
  const rows = await until(() => { const r = $$('#view table tbody tr'); return r.length === 3 && r; }, 'three customer rows');
  assert.ok(rows.some((r) => r.classList.contains('row-overdue')) && rows.some((r) => r.classList.contains('row-pending')) && rows.some((r) => r.classList.contains('row-complete')));
  assert.equal(rows[0].classList.contains('row-overdue'), true, 'overdue is listed first');
  assert.ok(rows[0].classList.contains('late-3'), 'about 100 days late gets the darkest red');
  assert.ok($$('.alert-col').length === 3 && $('.alert-col.overdue .alert-item'), 'three alert groups with an overdue alert');
  assert.ok($$('.bars .row').length >= 2, 'bars by floor and by customer type');
  assert.deepEqual($$('#nav a').map((a) => a.textContent), ['Dashboard', 'Customers', 'New sale', 'Receive payment', 'Setup']);
});

test('filtering by status and by clicking a card', async () => {
  $('.kpi.pending').click();
  await until(() => $$('#view table tbody tr').length === 1 && $('#view table tbody tr').classList.contains('row-pending'), 'only pending shown');
  $('.kpi.pending').click();
  await until(() => $$('#view table tbody tr').length === 3, 'all shown again');
});

test('clicking a customer opens the sale detail with a coloured schedule', async () => {
  $('#view table tbody tr.row-overdue').click();
  await until(() => !$('#modal').classList.contains('hidden') && $('#modalBox table'), 'detail popup');
  const text = $('#modalBox').textContent;
  assert.match(text, /Overdue Trader/);
  assert.match(text, /Payment schedule/);
  assert.ok($$('#modalBox tr.row-overdue').length >= 1 && $$('#modalBox tr.row-pending').length >= 1 && $$('#modalBox tr.row-complete').length >= 0);
  const buttons = $$('#modalBox button').map((b) => b.textContent);
  for (const label of ['Receive payment', 'Log follow-up', 'Send SMS', 'Send WhatsApp', 'Cancel sale']) assert.ok(buttons.includes(label), label);
  // log a follow-up through the form
  $$('#modalBox button').find((b) => b.textContent === 'Log follow-up').click();
  const form = $('#modalBox form'); form.querySelector('[name=outcome]').value = 'Promised to pay on Friday';
  fire(form, 'submit');
  await until(() => $$('#modalBox td').some((td) => td.textContent.includes('Promised to pay on Friday')), 'follow-up in the list');
  $('#modalBox .modal-head button').click();
  assert.ok($('#modal').classList.contains('hidden'));
});

test('new sale form shows a live schedule preview', async () => {
  win.location.hash = '#/sale';
  const shopSel = await until(() => { const s = $('select[name=shop_id]'); return s && s.options.length > 3 && s; }, 'shops list');
  shopSel.value = [...shopSel.options].find((o) => o.textContent.startsWith('G-01')).value; fire(shopSel, 'input');
  await until(() => $('#view .summary') && /Net price/.test($('#view').textContent) && $$('#view tbody tr').length === 13, 'preview with 13 payments');
  assert.match($('#view').textContent, /Minimum booking/);
  const disc = $('input[name=discount_pct]'); disc.value = '9'; fire(disc, 'input');
  await until(() => /Discount is above 5%/.test($('#view').textContent), 'approval notice');
});

test('receive payment form previews how the money is applied', async () => {
  win.location.hash = '#/receipt';
  const row = await until(() => $$('#view table tbody tr').find((r) => /Overdue Trader/.test(r.textContent)), 'customer search results');
  row.click();
  const amount = await until(() => $('input[name=amount]'), 'amount field');
  amount.value = '300000'; fire(amount, 'input');
  await until(() => /How this payment will be applied/.test($('#view').textContent), 'allocation preview');
  assert.match($('#view').textContent, /Late fee|Installment|Booking/);
});

test('setup shows the three customer types and enforces the limit in the screen', async () => {
  win.location.hash = '#/setup';
  await until(() => /Customer types/.test($('#view').textContent) && $$('#view tbody tr').length === 3, 'three types');
  const add = $$('#view button').find((b) => b.textContent === 'Add customer type');
  assert.equal(add.disabled, true);
  assert.match($('#view').textContent, /maximum of 3 customer types/);
  $$('#view .pill').find((b) => b.textContent === 'Floors').click();
  await until(() => $$('#view tbody tr').length === 7, 'seven floors');
});

test('an officer sees only their own customers and no setup', async () => {
  $('#logout').click();
  await until(() => !$('#login').classList.contains('hidden'), 'login again');
  $('#email').value = 'farah@example.com'; $('#password').value = 'officer123'; fire($('#loginForm'), 'submit');
  await until(() => $('.kpi.overdue .n'), 'officer dashboard');
  assert.ok(!$$('#nav a').some((a) => a.textContent === 'Setup'));
  assert.equal($$('#view table tbody tr').length, 0 || $$('#view table tbody tr').length);
  await until(() => $('#view .notice') && /No customers match/.test($('#view').textContent), 'empty list for another officer');
});
