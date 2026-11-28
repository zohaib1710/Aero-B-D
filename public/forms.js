// Entry forms: customers, new sale (live schedule preview), receive payment (live allocation preview)
(function () {
  const R = window.R, h = R.h;
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const num = (v) => (v === '' || v == null ? undefined : Number(v));

  // ================= Customers =================
  R.pages.customers = {
    async render(view) {
      const { types } = await R.loadLookups();
      const inp = (name, extra) => h('input', Object.assign({ name }, extra || {}));
      const typeSel = h('select', { name: 'type_id' }, types.map((t) => h('option', { value: t.id }, t.name)));
      const err = h('p', { class: 'error' });
      const listBox = h('div'); const search = h('input', { placeholder: 'Search name, CNIC or phone' });

      const loadList = async () => {
        const rows = await R.api('/customers?q=' + encodeURIComponent(search.value.trim()));
        listBox.replaceChildren(rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Name', 'Type', 'CNIC', 'Phone', 'WhatsApp']),
          h('tbody', {}, rows.map((c) => h('tr', {}, h('td', {}, h('b', {}, c.name)), h('td', {}, c.customer_type), h('td', {}, c.cnic || ''), h('td', {}, c.phone || ''), h('td', {}, c.whatsapp || ''))))))
          : h('p', { class: 'muted' }, 'No customers found.'));
      };
      search.oninput = debounce(() => loadList().catch(R.fail), 300);

      const form = h('form', { class: 'panel', onsubmit: async (ev) => {
        ev.preventDefault(); err.textContent = '';
        const f = new FormData(form);
        const body = { name: f.get('name').trim(), type_id: Number(f.get('type_id')) };
        for (const k of ['cnic', 'phone', 'whatsapp', 'address']) if (f.get(k).trim()) body[k] = f.get(k).trim();
        try { await R.api('/customers', { method: 'POST', body }); R.toast('Customer saved', 'good'); form.reset(); await loadList(); }
        catch (e) { err.textContent = e.message; }
      } },
        h('h3', {}, 'Add a customer'),
        h('div', { class: 'form-grid', style: 'grid-template-columns:1fr' },
          R.field('Full name', inp('name', { required: true }), true), R.field('Customer type', typeSel, true),
          R.field('CNIC (42101-1234567-1)', inp('cnic', { placeholder: '42101-1234567-1' })), R.field('Phone', inp('phone', { placeholder: '0300-1234567' })),
          R.field('WhatsApp (blank = same as phone)', inp('whatsapp')), R.field('Address', inp('address'))),
        err, h('button', { class: 'btn primary', type: 'submit' }, 'Save customer'));

      view.replaceChildren(h('h2', {}, 'Customers'), h('div', { class: 'split' }, form, h('div', {}, h('div', { class: 'filters' }, R.field('Search', search)), listBox)));
      await loadList();
    },
  };

  // ================= New sale =================
  R.pages.sale = {
    async render(view) {
      const { floors, officers } = await R.loadLookups();
      const isOfficer = R.state.user.role === 'officer';
      const shops = await R.api('/shops?status=available');
      const custSel = h('select', { name: 'customer_id' }, h('option', { value: '' }, 'Search and choose...'));
      const custSearch = h('input', { placeholder: 'Type to search customers' });
      const floorSel = R.select([{ value: '', label: 'All floors' }].concat(floors.map((x) => ({ value: x.id, label: x.name }))), '');
      const shopSel = h('select', { name: 'shop_id' });
      const officerSel = R.select(officers.map((o) => ({ value: o.id, label: o.name })), isOfficer ? '' : officers[0] && officers[0].id);
      if (isOfficer) officerSel.disabled = true;
      const inp = (name, value, extra) => h('input', Object.assign({ name, value }, extra || {}));
      const disc = inp('discount_pct', '0', { type: 'number', min: 0, max: 100, step: '0.5' });
      const booking = inp('booking_amount', '', { type: 'number', min: 1, placeholder: 'minimum shown on the right' });
      const count = inp('installments', '12', { type: 'number', min: 1, max: 240 });
      const first = inp('first_due', R.addMonths(R.today(), 1), { type: 'date' });
      const freq = inp('freq_months', '1', { type: 'number', min: 1 });
      const poss = inp('possession_amount', '', { type: 'number', min: 0 });
      const possDate = inp('possession_date', '', { type: 'date' });
      const err = h('p', { class: 'error' }); const previewBox = h('div', { class: 'panel' }, h('p', { class: 'muted' }, 'Choose a shop to see the price and payment schedule.'));
      let last = null;

      const fillShops = () => {
        const list = shops.filter((s) => !floorSel.value || String(s.floor_id) === floorSel.value);
        shopSel.replaceChildren(h('option', { value: '' }, list.length ? 'Choose a shop...' : 'No available shops'),
          ...list.map((s) => h('option', { value: s.id }, `${s.shop_no} · ${s.floor} · ${R.fmt(s.area_sqft)} sq ft · ${R.money(s.list_price)}`)));
      };
      const loadCustomers = async () => {
        const rows = await R.api('/customers?q=' + encodeURIComponent(custSearch.value.trim()));
        const keep = custSel.value;
        custSel.replaceChildren(h('option', { value: '' }, rows.length ? 'Choose a customer...' : 'No customers found'), ...rows.map((c) => h('option', { value: c.id }, `${c.name} · ${c.customer_type}${c.cnic ? ' · ' + c.cnic : ''}`)));
        custSel.value = keep;
      };

      const body = () => {
        const b = { shop_id: Number(shopSel.value), discount_pct: num(disc.value) ?? 0, installments: num(count.value) || 1, first_due: first.value,
          freq_months: num(freq.value) || 1, possession_amount: num(poss.value) ?? 0 };
        if (num(booking.value)) b.booking_amount = Number(booking.value);
        if (possDate.value) b.possession_date = possDate.value;
        return b;
      };
      const preview = debounce(async () => {
        if (!shopSel.value || !first.value) { last = null; previewBox.replaceChildren(h('p', { class: 'muted' }, 'Choose a shop and a first due date to see the schedule.')); return; }
        try {
          const p = (last = await R.api('/sales/preview', { method: 'POST', body: body() }));
          const box = (label, v) => h('div', {}, h('b', {}, v), h('span', {}, label));
          previewBox.replaceChildren(h('h3', {}, 'Price and payment schedule'),
            h('div', { class: 'summary' }, box('List price', R.money(p.list_price)), box('Net price (after discount)', R.money(p.net_price)), box('Minimum booking', R.money(p.min_booking)), box('Booking used', R.money(p.booking_amount))),
            p.needs_approval ? h('div', { class: 'notice' }, `Discount is above ${p.max_discount_no_approval}%. ${isOfficer ? 'A manager must enter this sale.' : 'As a manager you can approve it.'}`) : null,
            h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Item', 'Due date', '>Amount']),
              h('tbody', {}, p.schedule.map((r) => h('tr', {}, h('td', {}, r.seq === 0 ? 'Booking' : r.kind === 'possession' ? 'Possession' : 'Installment ' + r.seq), h('td', {}, r.due_date), h('td', { class: 'num' }, R.fmt(r.amount)))))),
              ), h('p', { class: 'muted' }, `Total ${R.money(p.schedule.reduce((s, r) => s + r.amount, 0))} in ${p.schedule.length} payments`));
        } catch (e) { last = null; previewBox.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
      }, 300);

      const form = h('form', { class: 'panel', onsubmit: async (ev) => {
        ev.preventDefault(); err.textContent = '';
        if (!custSel.value) { err.textContent = 'Choose a customer'; return; }
        if (!shopSel.value) { err.textContent = 'Choose a shop'; return; }
        const b = body(); b.customer_id = Number(custSel.value);
        if (!isOfficer && officerSel.value) b.officer_id = Number(officerSel.value);
        if (!b.booking_amount && last) b.booking_amount = last.min_booking;
        try {
          const r = await R.api('/sales', { method: 'POST', body: b });
          R.toast('Sale saved', 'good');
          shops.splice(shops.findIndex((s) => String(s.id) === shopSel.value), 1);
          fillShops(); booking.value = ''; previewBox.replaceChildren(h('p', { class: 'muted' }, 'Sale saved. Choose another shop for the next sale.'));
          R.openSale(r.sale_id);
        } catch (e) { err.textContent = e.message; }
      } },
        h('h3', {}, 'New shop sale'),
        h('div', { class: 'form-grid', style: 'grid-template-columns:1fr' },
          R.field('Find customer', custSearch), R.field('Customer', custSel, true),
          R.field('Floor', floorSel), R.field('Shop', shopSel, true),
          R.field('Sales officer (recovers the money)', officerSel),
          R.field('Discount (%)', disc), R.field('Booking amount (PKR)', booking), R.field('Number of installments', count),
          R.field('First installment due', first, true), R.field('Months between installments', freq),
          R.field('Possession payment (optional)', poss), R.field('Possession date', possDate)),
        err, h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save sale'), h('a', { href: '#/customers', class: 'btn' }, 'Add new customer')));

      floorSel.onchange = () => { fillShops(); preview(); };
      custSearch.oninput = debounce(() => loadCustomers().catch(R.fail), 300);
      [shopSel, disc, booking, count, first, freq, poss, possDate].forEach((e) => e.addEventListener('input', preview));
      fillShops(); await loadCustomers();
      view.replaceChildren(h('h2', {}, 'New sale'), h('div', { class: 'split' }, form, previewBox));
    },
  };

  // ================= Receive payment =================
  R.pages.receipt = {
    async render(view) {
      let sale = null;
      const search = h('input', { placeholder: 'Search customer, shop or phone' });
      const results = h('div'); const info = h('div'); const previewBox = h('div');
      const formBox = h('div', {}, h('div', { class: 'panel' }, h('h3', {}, '2. Enter the payment'), h('p', { class: 'muted' }, 'Choose a customer first.')));

      const showSale = (s) => {
        const box = (label, v) => h('div', {}, h('b', {}, v), h('span', {}, label));
        const late = s.status === 'overdue' ? R.lateClass(s.max_days_late) : '';
        info.replaceChildren(h('div', { class: 'panel' }, h('div', { class: 'modal-head' }, h('h3', {}, s.customer, ' · shop ', s.shop_no), R.chip(s.status === 'overdue' ? late : s.status, s.status)),
          h('div', { class: 'summary' }, box('Balance', R.money(s.balance)), box('Overdue', R.money(s.overdue_amount)), box('Late fees due', R.money(s.fee_due)), box('Next due', s.next_due || 'none'))));
      };

      const select = async (id) => {
        sale = (await R.api('/sales/' + id)).sale;
        if (sale.status === 'complete') {
          sale = null; info.replaceChildren(); previewBox.replaceChildren();
          formBox.replaceChildren(h('div', { class: 'notice good' }, 'This sale is fully paid. There is nothing left to receive.')); return;
        }
        showSale(sale); results.replaceChildren(); buildForm();
      };

      const find = async () => {
        const rows = (await R.api('/recovery/customers?q=' + encodeURIComponent(search.value.trim()))).filter((r) => r.status !== 'complete');
        results.replaceChildren(rows.length ? h('div', { class: 'table-wrap' }, h('table', {}, R.th(['Status', 'Customer', 'Shop', 'Floor', '>Balance']),
          h('tbody', {}, rows.slice(0, 15).map((r) => h('tr', { class: 'row-' + r.status, onclick: () => select(r.sale_id).catch(R.fail) },
            h('td', {}, R.chip(r.status)), h('td', {}, h('b', {}, r.customer)), h('td', {}, r.shop_no), h('td', {}, r.floor), h('td', { class: 'num' }, R.fmt(r.balance)))))))
          : h('p', { class: 'muted' }, 'No sales with money still to recover.'));
      };
      search.oninput = debounce(() => find().catch(R.fail), 300);

      function buildForm() {
        const amount = h('input', { name: 'amount', type: 'number', min: 1, required: true, placeholder: 'Amount received' });
        const mode = R.select([{ value: 'cash', label: 'Cash' }, { value: 'bank', label: 'Bank transfer' }, { value: 'cheque', label: 'Cheque' }], 'cash');
        const chq = h('input', { placeholder: 'Cheque number' }); const chqField = R.field('Cheque number', chq, true); chqField.classList.add('hidden');
        const date = h('input', { type: 'date', value: R.today() });
        const err = h('p', { class: 'error' });
        const fullBtn = h('button', { class: 'btn small', type: 'button', onclick: () => { amount.value = sale.overdue_amount + sale.fee_due || sale.balance; doPreview(); } }, 'Fill overdue + fees');
        const allBtn = h('button', { class: 'btn small', type: 'button', onclick: () => { amount.value = sale.balance + sale.fee_due; doPreview(); } }, 'Fill full balance');

        const doPreview = debounce(async () => {
          const a = Number(amount.value);
          if (!a || a <= 0) { previewBox.replaceChildren(); return; }
          try {
            const p = await R.api('/receipts/preview', { method: 'POST', body: { sale_id: sale.sale_id, amount: a } });
            previewBox.replaceChildren(h('div', { class: 'panel' }, h('h3', {}, 'How this payment will be applied'),
              mode.value === 'cheque' ? h('div', { class: 'notice' }, 'A cheque is held and applied only when it clears.') : null,
              h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Applied to', '>Due', '>Paid now']),
                h('tbody', {}, p.lines.filter((l) => l.applied > 0).map((l) => h('tr', {}, h('td', {}, l.label), h('td', { class: 'num' }, R.fmt(l.due)), h('td', { class: 'num' }, R.fmt(l.applied))))))),
              p.advance > 0 ? h('div', { class: 'notice good' }, `${R.money(p.advance)} is more than is owed and will be kept as an advance.`) : null));
          } catch (e) { previewBox.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
        }, 250);

        mode.onchange = () => { chqField.classList.toggle('hidden', mode.value !== 'cheque'); doPreview(); };
        amount.oninput = doPreview;

        formBox.replaceChildren(h('form', { class: 'panel', onsubmit: async (ev) => {
          ev.preventDefault(); err.textContent = '';
          if (mode.value === 'cheque' && !chq.value.trim()) { err.textContent = 'Enter the cheque number'; return; }
          const body = { sale_id: sale.sale_id, amount: Number(amount.value), mode: mode.value, received_on: date.value };
          if (mode.value === 'cheque') body.cheque_no = chq.value.trim();
          try {
            const r = await R.api('/receipts', { method: 'POST', body });
            R.toast(mode.value === 'cheque' ? 'Cheque recorded. It will be applied when it clears.' : `Payment saved. Sale is now ${r.sale_status.status}.`, 'good');
            previewBox.replaceChildren();
            await select(sale.sale_id);
          } catch (e) { err.textContent = e.message; }
        } }, h('h3', {}, 'Record a payment'),
          h('div', { class: 'form-grid' }, R.field('Amount (PKR)', amount, true), R.field('Payment mode', mode, true), chqField, R.field('Date received', date, true)),
          h('div', { class: 'actions', style: 'margin-bottom:10px' }, fullBtn, allBtn), err, h('button', { class: 'btn primary', type: 'submit' }, 'Save payment')));
      }

      view.replaceChildren(h('h2', {}, 'Receive payment'), h('div', { class: 'split' },
        h('div', {}, h('div', { class: 'panel' }, h('h3', {}, '1. Find the customer'), R.field('Search', search), results), info),
        h('div', {}, formBox, previewBox)));
      if (R.preselectSale) { const id = R.preselectSale; R.preselectSale = null; await select(id).catch(R.fail); } else await find().catch(R.fail);
    },
  };
})();
