// Core helpers: DOM builder, API calls, modal, toast, small forms, routing
(function () {
  const R = (window.R = { state: { user: null, token: null, lookups: null }, pages: {}, current: null });

  R.$ = (sel, root) => (root || document).querySelector(sel);

  // Build DOM safely (text is never parsed as HTML)
  R.h = function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    let value;
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'value') value = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'disabled' || k === 'selected') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    if (value !== undefined) e.value = value;
    return e;
  };
  const h = R.h;

  R.fmt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  R.money = (n) => 'PKR ' + R.fmt(n);
  const pad = (n) => String(n).padStart(2, '0');
  R.today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  R.addMonths = (iso, n) => {
    const d = new Date(iso + 'T12:00:00'); d.setMonth(d.getMonth() + n);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  R.can = (...roles) => !!R.state.user && roles.includes(R.state.user.role);

  // ---- API ----
  R.api = async function api(path, opts) {
    const o = opts || {};
    const res = await fetch('/api' + path, {
      method: o.method || 'GET',
      headers: Object.assign({ 'Content-Type': 'application/json' }, R.state.token ? { Authorization: 'Bearer ' + R.state.token } : {}),
      body: o.body ? JSON.stringify(o.body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (res.status === 401 && R.state.token) { R.logout(); throw new Error('Please sign in again'); }
    if (!res.ok) {
      const detail = data && data.details ? ': ' + data.details.join('; ') : '';
      throw new Error(((data && data.error) || 'Request failed') + detail);
    }
    return data;
  };

  // ---- Toast ----
  R.toast = function (msg, kind) {
    const box = R.$('#toast');
    const el = h('div', { class: kind || '' }, msg);
    box.append(el);
    setTimeout(() => el.remove(), kind === 'bad' ? 6000 : 3200);
  };
  R.fail = (e) => R.toast(e.message || String(e), 'bad');

  // ---- Modal ----
  R.openModal = function (content, narrow) {
    const box = R.$('#modalBox');
    box.className = 'modal-box' + (narrow ? ' narrow' : '');
    box.replaceChildren(content);
    R.$('#modal').classList.remove('hidden');
  };
  R.closeModal = function () { R.$('#modal').classList.add('hidden'); R.$('#modalBox').replaceChildren(); };

  // A small popup form. Resolves with the values, or null if cancelled.
  R.ask = function (title, fields, okLabel) {
    return new Promise((resolve) => {
      const inputs = {};
      const grid = h('div', { class: 'form-grid', style: 'grid-template-columns:1fr' });
      for (const f of fields) {
        let input;
        if (f.type === 'select') input = h('select', {}, f.options.map((o) => h('option', { value: o.value }, o.label)));
        else if (f.type === 'textarea') input = h('textarea', { rows: 3 });
        else input = h('input', { type: f.type || 'text', step: f.step, min: f.min, max: f.max });
        if (f.value !== undefined) input.value = f.value;
        inputs[f.name] = input;
        grid.append(h('label', { class: 'field' }, h('span', {}, f.label, f.required ? h('b', {}, ' *') : ''), input));
      }
      const err = h('p', { class: 'error' });
      const done = (v) => { R.closeModal(); resolve(v); };
      const form = h('form', { onsubmit: (ev) => {
        ev.preventDefault();
        const out = {};
        for (const f of fields) {
          const v = inputs[f.name].value.trim();
          if (f.required && !v) { err.textContent = `${f.label} is required`; return; }
          out[f.name] = v;
        }
        done(out);
      } }, h('h2', {}, title), grid, err,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, okLabel || 'Save'),
        h('button', { class: 'btn', type: 'button', onclick: () => done(null) }, 'Cancel')));
      R.openModal(form, true);
      const first = Object.values(inputs)[0]; if (first) first.focus();
    });
  };

  // ---- Small building blocks ----
  R.field = (label, input, required) => h('label', { class: 'field' }, h('span', {}, label, required ? h('b', {}, ' *') : ''), input);
  R.select = (options, value) => h('select', { value }, options.map((o) => h('option', { value: o.value }, o.label)));
  R.chip = (status, text) => h('span', { class: 'chip ' + status }, text || status);
  // Overdue gets darker the later the payment: up to 30 days, 31-60, over 60
  R.lateClass = (days) => (days > 60 ? 'late-3' : days > 30 ? 'late-2' : 'late-1');
  R.th = (cols) => h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.startsWith('>') ? 'num' : '' }, c.replace(/^>/, '')))));

  // Floors, customer types and officers are needed by several forms
  R.loadLookups = async function (force) {
    if (R.state.lookups && !force) return R.state.lookups;
    const [floors, types, officers] = await Promise.all([R.api('/floors'), R.api('/customer-types'), R.api('/officers')]);
    return (R.state.lookups = { floors, types, officers });
  };

  // ---- Login, logout, routing ----
  R.logout = function () {
    sessionStorage.removeItem('rm_token'); sessionStorage.removeItem('rm_user');
    R.state.token = null; R.state.user = null; R.state.lookups = null;
    if (R.current && R.pages[R.current] && R.pages[R.current].cleanup) R.pages[R.current].cleanup();
    R.closeModal();
    R.$('#app').classList.add('hidden'); R.$('#login').classList.remove('hidden');
  };

  R.navItems = () => [
    { id: 'dashboard', label: 'Dashboard', roles: ['admin', 'manager', 'accounts', 'officer'] },
    { id: 'customers', label: 'Customers', roles: ['admin', 'manager', 'accounts', 'officer'] },
    { id: 'sale', label: 'New sale', roles: ['admin', 'manager', 'officer'] },
    { id: 'receipt', label: 'Receive payment', roles: ['admin', 'manager', 'accounts'] },
    { id: 'setup', label: 'Setup', roles: ['admin', 'manager'] },
  ].filter((n) => n.roles.includes(R.state.user.role));

  R.go = async function (id) {
    const items = R.navItems();
    if (!items.some((n) => n.id === id)) id = 'dashboard';
    if (R.current && R.pages[R.current] && R.pages[R.current].cleanup) R.pages[R.current].cleanup();
    R.current = id;
    R.$('#nav').replaceChildren(...items.map((n) => h('a', { href: '#/' + n.id, class: n.id === id ? 'on' : '' }, n.label)));
    const view = R.$('#view');
    view.replaceChildren(h('p', { class: 'muted' }, 'Loading...'));
    try { await R.pages[id].render(view, R.routeArg); }
    catch (e) { view.replaceChildren(h('div', { class: 'notice bad' }, e.message)); }
  };

  R.start = async function () {
    R.$('#login').classList.add('hidden'); R.$('#app').classList.remove('hidden');
    R.$('#userName').textContent = `${R.state.user.name} (${R.state.user.role})`;
    await R.loadLookups(true).catch(R.fail);
    const [, id, arg] = (location.hash.match(/^#\/(\w+)(?:\/(\d+))?/) || []);
    R.routeArg = arg;
    R.go(id || 'dashboard');
  };
})();
