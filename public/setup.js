// Setup: floors, customer types (max 3), shops (single and bulk), settings
(function () {
  const R = window.R, h = R.h;
  let tab = 'types';

  const reload = async () => { R.state.lookups = null; await R.go('setup'); };
  const run = async (fn, msg) => { try { await fn(); if (msg) R.toast(msg, 'good'); await reload(); } catch (e) { R.fail(e); } };
  const numOrNull = (v) => (v === '' ? null : Number(v));

  // ---------- Customer types ----------
  async function typesSection() {
    const types = await R.api('/customer-types');
    const edit = async (t) => {
      const v = await R.ask(t ? 'Edit customer type' : 'New customer type', [
        { name: 'name', label: 'Name', value: t ? t.name : '', required: true },
        { name: 'description', label: 'Description', value: t ? t.description || '' : '' },
        { name: 'grace_days', label: 'Grace days (blank = default setting)', type: 'number', min: 0, value: t && t.grace_days != null ? t.grace_days : '' },
        { name: 'late_fee_pct_month', label: 'Late fee % per month (blank = default)', type: 'number', step: '0.5', min: 0, value: t && t.late_fee_pct_month != null ? t.late_fee_pct_month : '' }]);
      if (!v) return;
      const body = { name: v.name, description: v.description || null, grace_days: numOrNull(v.grace_days), late_fee_pct_month: numOrNull(v.late_fee_pct_month) };
      run(() => R.api(t ? '/customer-types/' + t.id : '/customer-types', { method: t ? 'PATCH' : 'POST', body }), 'Customer type saved');
    };
    const full = types.length >= 3;
    return h('div', {},
      h('div', { class: 'actions', style: 'margin-bottom:10px' }, h('button', { class: 'btn primary', disabled: full, onclick: () => edit(null) }, 'Add customer type'),
        h('span', { class: 'muted' }, full ? 'The maximum of 3 customer types has been reached.' : `${types.length} of 3 customer types used.`)),
      h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Name', 'Description', '>Grace days', '>Late fee % / month', '>Customers', '']),
        h('tbody', {}, types.map((t) => h('tr', {}, h('td', {}, h('b', {}, t.name)), h('td', {}, t.description || ''),
          h('td', { class: 'num' }, t.grace_days != null ? t.grace_days : 'default'), h('td', { class: 'num' }, t.late_fee_pct_month != null ? t.late_fee_pct_month : 'default'), h('td', { class: 'num' }, t.customers),
          h('td', { class: 'actions' }, h('button', { class: 'btn small', onclick: () => edit(t) }, 'Edit'),
            h('button', { class: 'btn small danger', disabled: t.customers > 0, title: t.customers ? 'In use' : '', onclick: () => confirm(`Delete "${t.name}"?`) && run(() => R.api('/customer-types/' + t.id, { method: 'DELETE' }), 'Deleted') }, 'Delete'))))))),
      h('p', { class: 'muted' }, 'Each type can have its own grace days and late fee rate. A blank value uses the default in Settings.'));
  }

  // ---------- Floors ----------
  async function floorsSection() {
    const floors = await R.api('/floors');
    const edit = async (f) => {
      const v = await R.ask(f ? 'Edit floor' : 'New floor', [
        { name: 'code', label: 'Short code (used in shop numbers, e.g. B, G, 1)', value: f ? f.code : '', required: true },
        { name: 'name', label: 'Name', value: f ? f.name : '', required: true },
        { name: 'sort_order', label: 'Order (0 = lowest floor)', type: 'number', value: f ? f.sort_order : floors.length, required: true }]);
      if (v) run(() => R.api(f ? '/floors/' + f.id : '/floors', { method: f ? 'PATCH' : 'POST', body: { code: v.code, name: v.name, sort_order: Number(v.sort_order) } }), 'Floor saved');
    };
    return h('div', {}, h('div', { class: 'actions', style: 'margin-bottom:10px' }, h('button', { class: 'btn primary', onclick: () => edit(null) }, 'Add floor')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Order', 'Code', 'Name', '>Shops', '']),
        h('tbody', {}, floors.map((f) => h('tr', {}, h('td', {}, f.sort_order), h('td', {}, f.code), h('td', {}, h('b', {}, f.name)), h('td', { class: 'num' }, f.shops),
          h('td', {}, h('button', { class: 'btn small', onclick: () => edit(f) }, 'Edit'))))))));
  }

  // ---------- Shops ----------
  async function shopsSection() {
    const floors = await R.api('/floors');
    const filter = R.select([{ value: '', label: 'All floors' }].concat(floors.map((f) => ({ value: f.id, label: f.name }))), '');
    const box = h('div');
    const loadShops = async () => {
      const shops = await R.api('/shops' + (filter.value ? '?floor_id=' + filter.value : ''));
      box.replaceChildren(h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Shop', 'Floor', '>Area (sq ft)', '>Rate / sq ft', '>List price', 'Status', '']),
        h('tbody', {}, shops.map((s) => h('tr', {}, h('td', {}, h('b', {}, s.shop_no)), h('td', {}, s.floor), h('td', { class: 'num' }, R.fmt(s.area_sqft)), h('td', { class: 'num' }, R.fmt(s.rate_per_sqft)), h('td', { class: 'num' }, R.fmt(s.list_price)),
          h('td', {}, R.chip(s.status === 'available' ? 'pending' : 'complete', s.status)),
          h('td', {}, s.status === 'available' ? h('button', { class: 'btn small', onclick: async () => {
            const v = await R.ask('Edit shop ' + s.shop_no, [{ name: 'area_sqft', label: 'Area (sq ft)', type: 'number', value: s.area_sqft, required: true }, { name: 'rate_per_sqft', label: 'Rate per sq ft (PKR)', type: 'number', value: s.rate_per_sqft, required: true }]);
            if (v) { try { await R.api('/shops/' + s.id, { method: 'PATCH', body: { area_sqft: Number(v.area_sqft), rate_per_sqft: Number(v.rate_per_sqft) } }); R.toast('Shop updated', 'good'); loadShops(); } catch (e) { R.fail(e); } }
          } }, 'Edit') : null)))))));
    };
    filter.onchange = loadShops;

    // Create many shops on one floor in one go
    const bf = R.select(floors.map((f) => ({ value: f.id, label: f.name })), floors[0] && floors[0].id);
    const start = h('input', { type: 'number', min: 1, value: 1 }), cnt = h('input', { type: 'number', min: 1, max: 100, value: 5 });
    const area = h('input', { type: 'number', min: 1, placeholder: 'e.g. 350' }), rate = h('input', { type: 'number', min: 0, placeholder: 'e.g. 28000' });
    const err = h('p', { class: 'error' });
    const bulk = h('form', { class: 'panel', onsubmit: async (ev) => {
      ev.preventDefault(); err.textContent = '';
      try {
        const r = await R.api('/shops/bulk', { method: 'POST', body: { floor_id: Number(bf.value), start: Number(start.value), count: Number(cnt.value), area_sqft: Number(area.value), rate_per_sqft: Number(rate.value) } });
        R.toast(`${r.created} shops created`, 'good'); loadShops();
      } catch (e) { err.textContent = e.message; }
    } }, h('h3', {}, 'Add shops to a floor'),
      h('div', { class: 'form-grid' }, R.field('Floor', bf, true), R.field('First shop number', start, true), R.field('How many shops', cnt, true), R.field('Area each (sq ft)', area, true), R.field('Rate per sq ft (PKR)', rate, true)),
      err, h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Create shops'), h('span', { class: 'muted' }, 'Shop numbers look like B-01, G-02, 3-04 (floor code, dash, number).')));
    const wrap = h('div', {}, bulk, h('div', { class: 'filters' }, R.field('Show', filter)), box);
    await loadShops();
    return wrap;
  }

  // ---------- Settings ----------
  async function settingsSection() {
    const rows = await R.api('/settings');
    return h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Setting', 'What it does', '>Value', '']),
      h('tbody', {}, rows.map((s) => { const inp = h('input', { type: 'number', min: 0, step: 'any', value: s.value, style: 'max-width:120px;text-align:right' });
        return h('tr', {}, h('td', {}, h('b', {}, s.key)), h('td', { style: 'white-space:normal;min-width:260px' }, s.note || ''), h('td', { class: 'num' }, inp),
          h('td', {}, h('button', { class: 'btn small', onclick: () => run(() => R.api('/settings/' + s.key, { method: 'PUT', body: { value: inp.value } }), 'Setting saved') }, 'Save'))); }))));
  }

  R.pages.setup = {
    async render(view) {
      const sections = { types: ['Customer types', typesSection], floors: ['Floors', floorsSection], shops: ['Shops', shopsSection], settings: ['Rules and alerts', settingsSection] };
      const tabs = h('div', { class: 'pills', style: 'margin-bottom:14px' }, Object.entries(sections).map(([k, [label]]) =>
        h('button', { class: 'pill' + (k === tab ? ' on' : ''), type: 'button', onclick: () => { tab = k; R.go('setup'); } }, label)));
      view.replaceChildren(h('h2', {}, 'Setup'), tabs, await sections[tab][1]());
    },
  };
})();
