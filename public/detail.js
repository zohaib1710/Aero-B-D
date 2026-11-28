// Sale detail popup: schedule with colours, receipts, follow-ups, and the recovery actions
(function () {
  const R = window.R, h = R.h;

  const refreshBehind = () => { const p = R.pages[R.current]; if (p && p.refresh) p.refresh(); };

  R.openSale = async function openSale(saleId) {
    let d;
    try { d = await R.api('/sales/' + saleId); } catch (e) { return R.fail(e); }
    const s = d.sale;
    const reload = async () => { await openSale(saleId); refreshBehind(); };
    const run = async (fn, okMsg) => { try { await fn(); if (okMsg) R.toast(okMsg, 'good'); await reload(); } catch (e) { R.fail(e); } };
    const late = s.status === 'overdue' ? R.lateClass(s.max_days_late) : '';

    const head = h('div', { class: 'modal-head' },
      h('div', {},
        h('h2', {}, s.customer, ' ', R.chip(s.status === 'overdue' ? late : s.status, s.status)),
        h('div', { class: 'muted' }, `Shop ${s.shop_no} · ${s.floor} · ${s.customer_type} customer · ${s.phone || 'no phone'}`)),
      h('button', { class: 'btn', onclick: R.closeModal }, 'Close'));

    const box = (label, value) => h('div', {}, h('b', {}, value), h('span', {}, label));
    const summary = h('div', { class: 'summary' },
      box('Net price', R.money(s.net_price)), box('Received', R.money(s.received)), box('Balance', R.money(s.balance)),
      box('Overdue now', R.money(s.overdue_amount)), box('Late fees due', R.money(s.fee_due)),
      box('Next due', s.next_due || 'none'), box('Sales officer', s.officer), box('Grace days', s.grace_days));

    // ---- actions ----
    const fuForm = h('form', { class: 'panel hidden', onsubmit: (ev) => {
      ev.preventDefault();
      const f = new FormData(ev.target);
      const body = { sale_id: Number(saleId), channel: f.get('channel'), outcome: f.get('outcome'), note: f.get('note') || undefined };
      if (f.get('promise_date')) { body.promise_date = f.get('promise_date'); body.promise_amount = Number(f.get('promise_amount')); }
      run(() => R.api('/followups', { method: 'POST', body }), 'Follow-up saved');
    } },
      h('h3', {}, 'Log a follow-up'),
      h('div', { class: 'form-grid' },
        R.field('Contact method', h('select', { name: 'channel' }, ['call', 'visit', 'sms', 'whatsapp', 'note'].map((c) => h('option', { value: c }, c))), true),
        R.field('Outcome', h('input', { name: 'outcome', placeholder: 'e.g. Promised to pay on Friday', required: true }), true),
        R.field('Promise date (optional)', h('input', { name: 'promise_date', type: 'date' })),
        R.field('Promise amount', h('input', { name: 'promise_amount', type: 'number', min: 1 }))),
      R.field('Note', h('textarea', { name: 'note', rows: 2 })),
      h('div', { class: 'actions', style: 'margin-top:10px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save follow-up')));

    const remind = (ch) => run(async () => {
      const r = await R.api(`/sales/${saleId}/remind`, { method: 'POST', body: { channel: ch } });
      R.toast(`${ch === 'sms' ? 'SMS' : 'WhatsApp'} reminder sent`, 'good');
      return r;
    });
    const active = s.status !== 'complete';
    const actions = h('div', { class: 'actions' },
      active && R.can('admin', 'manager', 'accounts') ? h('button', { class: 'btn primary', onclick: () => { R.closeModal(); R.preselectSale = Number(saleId); location.hash = '#/receipt'; } }, 'Receive payment') : null,
      active ? h('button', { class: 'btn', onclick: () => fuForm.classList.toggle('hidden') }, 'Log follow-up') : null,
      active && !s.opt_out ? h('button', { class: 'btn', onclick: () => remind('sms') }, 'Send SMS') : null,
      active && !s.opt_out ? h('button', { class: 'btn', onclick: () => remind('whatsapp') }, 'Send WhatsApp') : null,
      active && R.can('admin', 'manager') ? h('button', { class: 'btn danger', onclick: async () => {
        const v = await R.ask('Cancel this sale', [{ name: 'reason', label: 'Reason', type: 'textarea', required: true }], 'Cancel sale');
        if (v) run(async () => { await R.api(`/sales/${saleId}/cancel`, { method: 'POST', body: v }); R.closeModal(); refreshBehind(); R.toast('Sale cancelled', 'good'); });
      } }, 'Cancel sale') : null);

    // ---- schedule ----
    const rows = d.schedule.map((i) => {
      const cls = i.status === 'overdue' ? R.lateClass(i.days_late) : '';
      const waive = i.fee_due > 0 && i.fee_id && R.can('admin', 'manager')
        ? h('button', { class: 'btn small', onclick: async () => {
            const v = await R.ask('Waive late fee', [
              { name: 'amount', label: `Amount (up to ${R.fmt(i.fee_due)})`, type: 'number', value: i.fee_due, required: true },
              { name: 'reason', label: 'Reason', type: 'textarea', required: true }], 'Waive');
            if (v) run(() => R.api(`/fees/${i.fee_id}/waive`, { method: 'POST', body: { amount: Number(v.amount), reason: v.reason } }), 'Fee waived');
          } }, 'Waive') : null;
      return h('tr', { class: 'row-' + i.status + ' ' + cls },
        h('td', {}, i.seq === 0 ? 'Booking' : i.kind === 'possession' ? 'Possession' : '#' + i.seq),
        h('td', {}, i.due_date), h('td', { class: 'num' }, R.fmt(i.amount)), h('td', { class: 'num' }, R.fmt(i.paid_amount)), h('td', { class: 'num' }, R.fmt(i.unpaid)),
        h('td', {}, R.chip(i.status === 'overdue' ? cls : i.status, i.status)),
        h('td', { class: 'num days' }, i.days_late || ''), h('td', { class: 'num' }, i.fee_due ? R.fmt(i.fee_due) : ''), h('td', {}, waive));
    });
    const schedule = h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Item', 'Due', '>Amount', '>Paid', '>Unpaid', 'Status', '>Days late', '>Late fee', '']), h('tbody', {}, rows)));

    // ---- receipts ----
    const rrows = d.receipts.map((r) => h('tr', {},
      h('td', {}, r.received_on), h('td', { class: 'num' }, R.fmt(r.amount)), h('td', {}, r.mode + (r.cheque_no ? ' ' + r.cheque_no : '')),
      h('td', {}, r.is_reversed ? `reversed (${r.reversal_reason})` : r.cheque_status === 'na' ? 'received' : r.cheque_status),
      h('td', { class: 'actions' },
        !r.is_reversed && r.cheque_status === 'received' && R.can('admin', 'manager', 'accounts') ? h('button', { class: 'btn small', onclick: () => run(() => R.api(`/receipts/${r.id}/clear`, { method: 'POST' }), 'Cheque cleared') }, 'Mark cleared') : null,
        !r.is_reversed && r.cheque_status !== 'na' && r.cheque_status !== 'bounced' && R.can('admin', 'manager', 'accounts') ? h('button', { class: 'btn small danger', onclick: async () => {
          const v = await R.ask('Cheque bounced', [{ name: 'reason', label: 'Reason', required: true }], 'Mark bounced');
          if (v) run(() => R.api(`/receipts/${r.id}/bounce`, { method: 'POST', body: v }), 'Cheque marked bounced');
        } }, 'Bounced') : null,
        !r.is_reversed && r.cheque_status === 'na' && R.can('admin', 'manager') ? h('button', { class: 'btn small danger', onclick: async () => {
          const v = await R.ask('Reverse this receipt', [{ name: 'reason', label: 'Reason', required: true }], 'Reverse');
          if (v) run(() => R.api(`/receipts/${r.id}/reverse`, { method: 'POST', body: v }), 'Receipt reversed');
        } }, 'Reverse') : null)));
    const receipts = d.receipts.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Date', '>Amount', 'Mode', 'State', '']), h('tbody', {}, rrows))) : h('p', { class: 'muted' }, 'No payments yet.');

    // ---- follow-ups and reminders ----
    const fus = d.followups.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Date', 'By', 'Method', 'Outcome', 'Promise']),
      h('tbody', {}, d.followups.map((f) => h('tr', {}, h('td', {}, f.created_at.slice(0, 10)), h('td', {}, f.officer), h('td', {}, f.channel), h('td', {}, f.outcome + (f.note ? ' - ' + f.note : '')),
        h('td', {}, f.promise_date ? `${R.fmt(f.promise_amount)} by ${f.promise_date} (${f.promise_status})` : ''))))))
      : h('p', { class: 'muted' }, 'No follow-ups yet.');
    const rem = d.reminders.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'plain' }, R.th(['Date', 'Channel', 'Status', 'Message']),
      h('tbody', {}, d.reminders.map((m) => h('tr', {}, h('td', {}, m.reminder_date), h('td', {}, m.channel), h('td', {}, m.status), h('td', { style: 'white-space:normal;min-width:260px' }, m.message))))))
      : h('p', { class: 'muted' }, 'No reminders sent yet.');

    R.openModal(h('div', {}, head, summary, actions, fuForm,
      h('h3', { style: 'margin-top:14px' }, 'Payment schedule'), schedule,
      h('h3', { style: 'margin-top:14px' }, 'Payments received'), receipts,
      h('h3', { style: 'margin-top:14px' }, 'Follow-ups'), fus,
      h('h3', { style: 'margin-top:14px' }, 'Reminders'), rem));
  };
})();
