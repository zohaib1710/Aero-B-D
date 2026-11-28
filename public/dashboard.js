// Dashboard: every customer's recovery status (complete / pending / overdue) with colours, alerts and filters
(function () {
  const R = window.R, h = R.h;
  const f = { floor: '', type: '', status: '', q: '' };
  let timer = null, ui = {};

  const qs = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

  function kpiCard(status, title, d, sub) {
    const info = (d.by_status || {})[status] || { count: 0, amount: 0 };
    return h('button', { class: `kpi ${status}${f.status === status ? ' on' : ''}`, type: 'button', title: 'Click to filter the list',
      onclick: () => { f.status = f.status === status ? '' : status; load(); } },
      h('div', { class: 'k' }, title), h('div', { class: 'n' }, info.count), h('div', { class: 's' }, sub(info)));
  }

  function bars(rows, labelKey, filterKey, idKey) {
    const max = Math.max(1, ...rows.map((r) => r.complete + r.pending + r.overdue));
    if (!rows.length) return h('p', { class: 'muted' }, 'No sales yet.');
    return h('div', { class: 'bars' }, rows.map((r) => {
      const total = r.complete + r.pending + r.overdue;
      const seg = (cls, n) => (n ? h('i', { class: cls, style: `width:${(n / max) * 100}%`, title: `${cls}: ${n}` }) : null);
      return h('div', { class: 'row', title: `${r[labelKey]}: ${r.overdue} overdue, ${r.pending} pending, ${r.complete} complete`,
        onclick: () => { f[filterKey] = String(f[filterKey]) === String(r[idKey]) ? '' : String(r[idKey]); syncFilterInputs(); load(); } },
        h('span', {}, r[labelKey]), h('div', { class: 'stack' }, seg('overdue', r.overdue), seg('pending', r.pending), seg('complete', r.complete)), h('span', { class: 'right' }, `${total} sale${total === 1 ? '' : 's'}`));
    }));
  }

  function alertCol(kind, title, data) {
    return h('div', { class: 'alert-col ' + kind },
      h('h3', {}, title, R.chip(kind, String(data.total))),
      data.items.length ? data.items.map((a) => h('div', { class: `alert-item ${kind} ${a.severity}`, onclick: () => R.openSale(a.sale_id) },
        a.message, h('small', {}, `${a.floor} · ${a.customer_type} · ${a.officer}`))) : h('p', { class: 'muted' }, 'Nothing here.'),
      data.total > data.items.length ? h('p', { class: 'muted' }, `+ ${data.total - data.items.length} more`) : null);
  }

  function table(rows) {
    if (!rows.length) return h('div', { class: 'notice' }, 'No customers match these filters.');
    const body = rows.map((r) => {
      const late = r.status === 'overdue' ? R.lateClass(r.max_days_late) : '';
      return h('tr', { class: `row-${r.status} ${late}`, onclick: () => R.openSale(r.sale_id) },
        h('td', {}, R.chip(r.status === 'overdue' ? late : r.status, r.status)),
        h('td', {}, h('b', {}, r.customer)), h('td', {}, r.customer_type), h('td', {}, r.shop_no), h('td', {}, r.floor),
        h('td', { class: 'num' }, R.fmt(r.net_price)), h('td', { class: 'num' }, R.fmt(r.received)), h('td', { class: 'num' }, R.fmt(r.balance)),
        h('td', { class: 'num' }, r.overdue_amount ? R.fmt(r.overdue_amount) : ''), h('td', { class: 'num days' }, r.status === 'overdue' ? r.max_days_late : ''),
        h('td', { class: 'num' }, r.fee_due ? R.fmt(r.fee_due) : ''), h('td', {}, r.next_due || 'paid in full'), h('td', {}, r.officer));
    });
    return h('div', { class: 'table-wrap' }, h('table', {}, R.th(['Status', 'Customer', 'Type', 'Shop', 'Floor', '>Net price', '>Received', '>Balance', '>Overdue', '>Days late', '>Late fee', 'Next due', 'Officer']), h('tbody', {}, body)));
  }

  function syncFilterInputs() { if (ui.floor) { ui.floor.value = f.floor; ui.type.value = f.type; ui.q.value = f.q; } }

  async function load() {
    const base = { floor_id: f.floor, type_id: f.type };
    try {
      const [d, rows, alerts] = await Promise.all([
        R.api('/recovery/dashboard?' + qs(base)),
        R.api('/recovery/customers?' + qs(Object.assign({ status: f.status, q: f.q }, base))),
        R.api('/recovery/alerts?limit=8'),
      ]);
      const money = (info) => R.money(info.amount);
      ui.kpis.replaceChildren(
        kpiCard('overdue', 'Overdue', d, (i) => `${money(i)} overdue · fees ${R.money(d.totals.late_fees)}`),
        kpiCard('pending', 'Pending', d, (i) => `${money(i)} still to come`),
        kpiCard('complete', 'Complete', d, (i) => `${money(i)} fully recovered`),
        h('div', { class: 'kpi total' }, h('div', { class: 'k' }, 'Total to recover'), h('div', { class: 'n' }, R.fmt(d.totals.balance)),
          h('div', { class: 's' }, `Received ${R.money(d.totals.received)} of ${R.money(d.totals.sale_value)}`)));
      ui.floors.replaceChildren(bars(d.by_floor, 'floor', 'floor', 'floor_id'));
      ui.types.replaceChildren(bars(d.by_type, 'type', 'type', 'type_id'));
      ui.alerts.replaceChildren(alertCol('overdue', 'Overdue alerts', alerts.overdue), alertCol('pending', 'Pending alerts (due soon)', alerts.pending), alertCol('complete', 'Complete (recently paid in full)', alerts.complete));
      ui.table.replaceChildren(table(rows));
      ui.count.textContent = `${rows.length} customer${rows.length === 1 ? '' : 's'} shown · updated ${new Date().toLocaleTimeString()}`;
      ui.pills.forEach((p) => p.classList.toggle('on', p.dataset.s === f.status));
    } catch (e) { R.fail(e); }
  }

  R.pages.dashboard = {
    async render(view) {
      const { floors, types } = await R.loadLookups();
      const opt = (rows, all) => [{ value: '', label: all }].concat(rows.map((r) => ({ value: r.id, label: r.name })));
      ui = {};
      ui.floor = R.select(opt(floors, 'All floors'), f.floor); ui.floor.onchange = () => { f.floor = ui.floor.value; load(); };
      ui.type = R.select(opt(types, 'All customer types'), f.type); ui.type.onchange = () => { f.type = ui.type.value; load(); };
      let t; ui.q = h('input', { placeholder: 'Customer, shop or phone', value: f.q });
      ui.q.oninput = () => { clearTimeout(t); t = setTimeout(() => { f.q = ui.q.value.trim(); load(); }, 300); };
      ui.pills = [['', 'All'], ['overdue', 'Overdue'], ['pending', 'Pending'], ['complete', 'Complete']].map(([s, label]) =>
        h('button', { class: 'pill', type: 'button', 'data-s': s, onclick: () => { f.status = s; load(); } }, label));
      ui.kpis = h('div', { class: 'kpis' }); ui.floors = h('div'); ui.types = h('div'); ui.alerts = h('div', { class: 'alerts' }); ui.table = h('div'); ui.count = h('span', { class: 'muted' });

      view.replaceChildren(
        h('div', { class: 'modal-head' }, h('h2', {}, 'Recovery dashboard'),
          h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'dot complete' }), 'Complete: fully paid'), h('span', {}, h('i', { class: 'dot pending' }), 'Pending: paid up to date, next due not reached'),
            h('span', {}, h('i', { class: 'dot overdue' }), 'Overdue: darker red = later (30, 60+ days)'))),
        ui.kpis,
        h('div', { class: 'grid2' },
          h('div', { class: 'panel' }, h('h3', {}, 'By floor (click a bar to filter)'), ui.floors),
          h('div', { class: 'panel' }, h('h3', {}, 'By customer type'), ui.types)),
        ui.alerts,
        h('div', { class: 'filters' }, R.field('Floor', ui.floor), R.field('Customer type', ui.type), R.field('Search', ui.q),
          h('div', { class: 'pills' }, ui.pills), h('button', { class: 'btn', type: 'button', onclick: load }, 'Refresh'), ui.count),
        ui.table);
      await load();
      timer = setInterval(load, 60000);
    },
    refresh: load,
    cleanup() { clearInterval(timer); timer = null; },
  };
})();
