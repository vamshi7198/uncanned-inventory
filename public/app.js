'use strict';

/* Uncanned Stock: a small single-page app with no build step.
   Views are plain functions that return DOM nodes. */
(() => {
  const $app = document.getElementById('app');
  const $overlay = document.getElementById('overlay-root');
  const S = { me: null, cfg: null, dirty: false, hist: null, hash: location.hash };

  // ---------------------------------------------------------------- helpers

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style') for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk, sv);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (['value', 'checked', 'disabled', 'selected', 'hidden'].includes(k)) el[k] = v;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    append(el, kids);
    return el;
  }
  /** Replaces an element's content, skipping null/false like h() does. */
  function fill(el, ...kids) {
    el.replaceChildren();
    append(el, kids);
  }
  function append(el, kids) {
    for (const k of kids.flat(Infinity)) {
      if (k === null || k === undefined || k === false) continue;
      el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    }
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    in: 'M12 3v12m0 0-5-5m5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    out: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm10 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
    stock: 'M4 20V10m6 10V4m6 16v-7m4 7H2',
    return: 'M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-4',
    count: 'M9 4h6v3H9zM7 5H5v16h14V5h-2M8 12l2 2 4-4M8 17h8',
    list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
    report: 'M6 2h9l5 5v15H6zM14 2v6h6M9 13h6M9 17h6',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    log: 'M12 8v4l3 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9z',
    check: 'M5 13l4 4L19 7',
  };
  function icon(name, cls = 'icon') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', cls);
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', ICONS[name]);
    svg.append(p);
    return svg;
  }

  const nf = new Intl.NumberFormat('en-IN');
  const fmt = (n) => nf.format(n || 0);
  const pad = (n) => String(n).padStart(2, '0');
  const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmtDate = (s) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
  const fmtMonth = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  function addMonths(day, months) {
    const [y, m, d] = day.split('-').map(Number);
    const target = new Date(y, m - 1 + months, 1);
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(d, last));
    return localDay(target);
  }
  function addDays(day, n) {
    const d = new Date(`${day}T00:00:00`);
    d.setDate(d.getDate() + n);
    return localDay(d);
  }

  const flavours = () => S.cfg.flavours;
  const zero = () => Object.fromEntries(flavours().map((f) => [f.code, 0]));
  const sum = (items) => flavours().reduce((t, f) => t + (items[f.code] || 0), 0);
  const isAdmin = () => S.me?.role === 'admin';
  const channelName = (code) => S.cfg.categories.flatMap((c) => c.channels).find((c) => c.code === code)?.name || code;
  const TYPE_LABEL = { in: 'Batch in', out: 'Shipment', return: 'Return' };

  // ---------------------------------------------------------------- API

  async function api(method, path, body) {
    let res;
    try {
      res = await fetch(`/api${path}`, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      const e = new Error('Could not reach the server. Check the internet connection and try again. This was NOT saved.');
      e.network = true;
      throw e;
    }
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (res.status === 401 && !['/login', '/setup', '/me'].includes(path)) {
      S.me = null;
      S.dirty = false;
      location.hash = '#/';
      render();
    }
    if (!res.ok) {
      const e = new Error(data?.error || `Something went wrong (${res.status})`);
      e.status = res.status;
      e.data = data || {};
      throw e;
    }
    return data;
  }

  /** Saves, asking the user to confirm any warnings the server raises. */
  async function saveWithConfirm(method, path, payload) {
    let confirm = [];
    for (;;) {
      try {
        return await api(method, path, { ...payload, confirm });
      } catch (e) {
        if (e.status === 409 && e.data.needsConfirm) {
          const ok = await modal({
            title: 'Please check',
            body: e.data.needsConfirm.map((n) => h('p', null, n.message)),
            ok: 'Yes, save it', cancel: 'No, go back',
            danger: e.data.needsConfirm.some((n) => n.code === 'NEGATIVE_STOCK'),
          });
          if (!ok) return null;
          confirm = [...new Set([...confirm, ...e.data.needsConfirm.map((n) => n.code)])];
        } else {
          throw e;
        }
      }
    }
  }

  // ---------------------------------------------------------------- overlays

  function modal({ title, body, ok = 'OK', cancel = 'Cancel', danger = false, input = null, focus = null }) {
    return new Promise((resolve) => {
      let field = null;
      if (input) field = h('input', { class: 'field', ...input });
      const close = (v) => {
        back.remove();
        document.removeEventListener('keydown', onKey);
        resolve(v);
      };
      const onKey = (ev) => { if (ev.key === 'Escape') close(input ? null : false); };
      const okBtn = h('button', { type: 'button', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
        onclick: () => close(input ? field.value : true) }, ok);
      const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'modal-title' },
        h('h2', { id: 'modal-title' }, title),
        h('div', { class: 'modal-body' }, body, field),
        h('div', { class: 'modal-actions' },
          cancel ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => close(input ? null : false) }, cancel) : null,
          okBtn));
      const back = h('div', { class: 'backdrop' }, box);
      document.addEventListener('keydown', onKey);
      $overlay.append(back);
      (focus || field || okBtn).focus();
    });
  }

  function savedScreen({ title, lines = [], actions }) {
    S.dirty = false;
    const back = h('div', { class: 'backdrop saved-backdrop' });
    const close = () => back.remove();
    back.append(h('div', { class: 'saved', role: 'alertdialog', 'aria-labelledby': 'saved-title' },
      h('div', { class: 'saved-tick' }, icon('check', 'tick')),
      h('h2', { id: 'saved-title' }, title),
      lines.map((l) => (l instanceof Node ? l : h('p', null, l))),
      h('div', { class: 'saved-actions' }, actions.map((a, i) => h('button', {
        type: 'button', class: `btn ${i === 0 ? 'btn-primary' : 'btn-ghost'} btn-block`,
        onclick: () => { close(); a.run(); },
      }, a.label)))));
    $overlay.append(back);
    back.querySelector('button').focus();
  }

  function toast(text) {
    const t = h('div', { class: 'toast', role: 'status' }, text);
    $overlay.append(t);
    setTimeout(() => t.remove(), 2600);
  }

  // ---------------------------------------------------------------- form pieces

  function pageHead(title, back = '#/', sub = null) {
    return h('div', { class: 'page-head' },
      h('a', { href: back, class: 'back' }, '‹ Back'),
      h('h1', null, title),
      sub ? h('p', { class: 'muted' }, sub) : null);
  }

  const errorBox = () => h('div', { class: 'form-error', role: 'alert', hidden: true });
  function showError(box, msg) {
    box.textContent = msg;
    box.hidden = !msg;
    if (msg) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function field(label, control, hint) {
    return h('label', { class: 'fld' }, h('span', { class: 'fld-label' }, label), control,
      hint ? h('span', { class: 'fld-hint' }, hint) : null);
  }

  function dateInput(value, { max } = {}) {
    return h('input', { type: 'date', class: 'field', value: value || '', max: max || null, required: true });
  }

  function select(options, value, cls = 'field') {
    const el = h('select', { class: cls });
    for (const o of options) {
      if (o.group) {
        el.append(h('optgroup', { label: o.group }, o.options.map((x) => h('option', { value: x.value }, x.label))));
      } else {
        el.append(h('option', { value: o.value }, o.label));
      }
    }
    el.value = value ?? '';
    return el;
  }

  function stepper({ value = 0, label, quick = [], onChange, small = false }) {
    const input = h('input', {
      type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: '7', class: 'step-input',
      value: String(value || 0), 'aria-label': label, autocomplete: 'off',
    });
    const get = () => { const n = parseInt(input.value, 10); return Number.isFinite(n) ? n : 0; };
    const set = (n) => { input.value = String(Math.max(0, n)); S.dirty = true; onChange?.(get()); };
    input.addEventListener('input', () => {
      const clean = input.value.replace(/\D/g, '');
      if (clean !== input.value) input.value = clean;
      S.dirty = true;
      onChange?.(get());
    });
    input.addEventListener('focus', () => input.select());
    input.addEventListener('blur', () => { if (input.value === '') input.value = '0'; });
    const el = h('div', { class: `stepper${small ? ' small' : ''}` },
      h('div', { class: 'step-row' },
        h('button', { type: 'button', class: 'step-btn', 'aria-label': `Less ${label}`, onclick: () => set(get() - 1) }, '−'),
        input,
        h('button', { type: 'button', class: 'step-btn', 'aria-label': `More ${label}`, onclick: () => set(get() + 1) }, '+')),
      quick.length ? h('div', { class: 'quick' }, quick.map((q) => h('button', {
        type: 'button', class: 'chip', onclick: () => set(get() + q),
      }, `+${q}`))) : null);
    return { el, get, set: (n) => { input.value = String(n); } };
  }

  function flavourTag(f, text) {
    return h('span', { class: 'ftag', style: { '--fc': f.colour } }, h('i', { class: 'dot' }), text ?? f.name);
  }

  /** One counter per flavour. */
  function flavourCounts({ values = {}, quick = [], onChange }) {
    const steppers = {};
    const rows = flavours().map((f) => {
      steppers[f.code] = stepper({ value: values[f.code] || 0, label: `${f.name} cans`, quick, onChange: () => onChange?.() });
      return h('div', { class: 'frow', style: { '--fc': f.colour } },
        h('div', { class: 'frow-name' }, h('i', { class: 'swatch' }), f.name),
        steppers[f.code].el);
    });
    return {
      el: h('div', { class: 'fcounts' }, rows),
      get: () => Object.fromEntries(flavours().map((f) => [f.code, steppers[f.code].get()])),
    };
  }

  function itemsLine(items, { showZero = false } = {}) {
    return h('div', { class: 'items-line' },
      flavours().filter((f) => showZero || items[f.code]).map((f) => flavourTag(f, `${f.name} ${fmt(items[f.code])}`)));
  }

  /** Text box for a party name with tap-to-fill suggestions from earlier entries. */
  function partyPicker({ value = '', placeholder = '', channel = () => null, source = '/parties' }) {
    let parties = [];
    const input = h('input', { type: 'text', class: 'field', value, placeholder, autocomplete: 'off', autocapitalize: 'words', maxlength: '120' });
    const box = h('div', { class: 'suggest' });
    function refresh() {
      const q = input.value.trim().toLowerCase();
      const ch = channel();
      let list = parties;
      if (q) list = list.filter((p) => p.name.toLowerCase().includes(q) && p.name.toLowerCase() !== q);
      else if (ch) list = [...list.filter((p) => p.channels.includes(ch)), ...list.filter((p) => !p.channels.includes(ch))];
      fill(box, ...list.slice(0, 8).map((p) => h('button', {
        type: 'button', class: 'chip chip-party',
        onclick: () => { input.value = p.name; S.dirty = true; refresh(); },
      }, p.name)));
      box.hidden = box.childElementCount === 0;
    }
    input.addEventListener('input', () => { S.dirty = true; refresh(); });
    api('GET', source).then((p) => { parties = p; refresh(); }).catch(() => {});
    return { el: h('div', null, input, box), get: () => input.value.trim(), refresh, input };
  }

  function notesBox(value) {
    const ta = h('textarea', { class: 'field', rows: '2', maxlength: '1000', placeholder: 'Anything to remember (optional)' });
    ta.value = value || '';
    return ta;
  }

  // ---------------------------------------------------------------- login

  async function viewLogin() {
    const { needsSetup } = await api('GET', '/setup-status');
    if (needsSetup) return viewSetup();
    const users = await api('GET', '/login-users');
    const wrap = h('div', { class: 'login' },
      h('div', { class: 'login-brand' }, h('img', { src: 'icon.svg', alt: '', class: 'login-logo' }), h('h1', null, 'Uncanned Stock')),
      h('p', { class: 'lead' }, 'Who are you?'),
      h('div', { class: 'who-list' }, users.map((u) => h('button', {
        type: 'button', class: 'btn btn-who', onclick: () => wrap.replaceWith(pinPad(u)),
      }, u.name))));
    return wrap;
  }

  function pinPad(user) {
    let pin = '';
    const dots = h('div', { class: 'pin-dots', 'aria-live': 'polite' });
    const err = h('p', { class: 'pin-error', role: 'alert' });
    const drawDots = () => fill(dots, ...Array.from({ length: Math.max(4, pin.length) }, (_, i) => h('i', { class: i < pin.length ? 'on' : '' })));
    const press = (d) => { if (pin.length < 8) { pin += d; err.textContent = ''; drawDots(); } };
    const del = () => { pin = pin.slice(0, -1); drawDots(); };
    async function submit() {
      if (pin.length < 4) { err.textContent = 'Enter your PIN'; return; }
      try {
        const r = await api('POST', '/login', { userId: user.id, pin });
        S.me = r.user;
        document.removeEventListener('keydown', onKey);
        await boot();
      } catch (e) {
        pin = ''; drawDots(); err.textContent = e.message;
      }
    }
    const onKey = (ev) => {
      if (/^\d$/.test(ev.key)) press(ev.key);
      else if (ev.key === 'Backspace') del();
      else if (ev.key === 'Enter') submit();
    };
    document.addEventListener('keydown', onKey);
    drawDots();
    const key = (label, fn, cls = '') => h('button', { type: 'button', class: `key ${cls}`, onclick: fn }, label);
    return h('div', { class: 'login' },
      h('p', { class: 'lead' }, `Hi ${user.name}, enter your PIN`),
      dots, err,
      h('div', { class: 'keypad' },
        ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => key(d, () => press(d))),
        key('⌫', del, 'key-soft'), key('0', () => press('0')), key('OK', submit, 'key-ok')),
      h('button', { type: 'button', class: 'link-btn', onclick: () => { document.removeEventListener('keydown', onKey); render(); } }, 'Not you?'));
  }

  function viewSetup() {
    const name = h('input', { class: 'field', type: 'text', autocomplete: 'name', maxlength: '40' });
    const pin = h('input', { class: 'field', type: 'password', inputmode: 'numeric', maxlength: '8', autocomplete: 'new-password' });
    const pin2 = h('input', { class: 'field', type: 'password', inputmode: 'numeric', maxlength: '8', autocomplete: 'new-password' });
    const err = errorBox();
    return h('form', {
      class: 'card narrow',
      onsubmit: async (ev) => {
        ev.preventDefault();
        if (pin.value !== pin2.value) return showError(err, 'The two PINs are different');
        try {
          const r = await api('POST', '/setup', { name: name.value, pin: pin.value });
          S.me = r.user;
          await boot();
        } catch (e) { showError(err, e.message); }
      },
    },
    h('h1', null, 'Set up Uncanned Stock'),
    h('p', { class: 'muted' }, 'Create the admin account. You can add the warehouse staff after this.'),
    err,
    field('Your name', name),
    field('Choose a PIN (4 to 8 digits)', pin),
    field('Type the PIN again', pin2),
    h('button', { type: 'submit', class: 'btn btn-primary btn-block' }, 'Create admin'));
  }

  // ---------------------------------------------------------------- home

  async function viewHome() {
    const big = (href, cls, ic, title, sub) => h('a', { href, class: `big-btn ${cls}` },
      icon(ic, 'big-icon'), h('span', { class: 'big-text' }, h('b', null, title), h('small', null, sub)));
    const small = (href, ic, title) => h('a', { href, class: 'small-btn' }, icon(ic), h('span', null, title));
    const strip = h('div', { class: 'stock-strip' });
    api('GET', '/dashboard').then((d) => {
      fill(strip, 
        h('div', { class: 'strip-row' }, flavours().map((f) => h('div', {
          class: `strip-item${d.lowStock.some((l) => l.flavour === f.code) ? ' low' : ''}`, style: { '--fc': f.colour },
        }, h('i', { class: 'swatch' }), h('span', null, f.name), h('b', null, fmt(d.stock[f.code]))))),
        d.lowStock.length ? h('p', { class: 'warn-line' }, '⚠ Low stock: ', d.lowStock.map((l) => flavours().find((f) => f.code === l.flavour).name).join(', ')) : null,
      );
    }).catch(() => {});
    const mode = localStorage.getItem('uinv-mode') === 'pr' ? 'pr' : 'cans';
    const modeBtn = (m, label) => h('button', {
      type: 'button', class: 'seg', 'aria-pressed': String(mode === m),
      onclick: () => { localStorage.setItem('uinv-mode', m); render(); },
    }, label);
    const switcher = h('div', { class: 'mode-switch' }, h('div', { class: 'segs segs-wide' }, modeBtn('cans', 'Cans'), modeBtn('pr', 'PR items')));
    if (mode === 'pr') return prHome(switcher, big, small);
    return h('div', { class: 'home' },
      switcher,
      h('div', { class: 'big-grid' },
        big('#/batch', 'b-in', 'in', 'Add batch', 'Cans received'),
        big('#/ship', 'b-out', 'out', 'Add shipment', 'Cans going out'),
        big('#/stock', 'b-view', 'stock', 'View stock', 'Stock & batches')),
      strip,
      h('div', { class: 'small-grid' },
        small('#/return', 'return', 'Add return'),
        small('#/count', 'count', 'Count stock'),
        small('#/history', 'list', 'History'),
        isAdmin() ? small('#/reports', 'report', 'Monthly report') : null,
        isAdmin() ? small('#/settings', 'settings', 'Settings') : null,
        isAdmin() ? small('#/audit', 'log', 'Change log') : null));
  }

  async function currentStock() {
    try { return (await api('GET', '/dashboard')).stock; } catch { return null; }
  }

  // ---------------------------------------------------------------- batch in

  async function viewBatch(entry = null) {
    const today = localDay();
    const err = errorBox();
    const date = dateInput(entry?.date || today, { max: today });
    const batchNo = h('input', { type: 'text', class: 'field', value: entry?.batchNo || '', autocapitalize: 'characters', maxlength: '60', placeholder: 'e.g. UC-2412-01' });
    const mfg = dateInput(entry?.mfgDate || '', { max: today });
    const exp = dateInput(entry?.expiryDate || '');
    const months = S.cfg.settings.shelfLifeMonths;
    mfg.addEventListener('change', () => {
      if (months > 0 && mfg.value && !exp.value) exp.value = addMonths(mfg.value, months);
    });
    const total = h('div', { class: 'total-line' });
    const counts = flavourCounts({ values: entry?.items, quick: [24, 240], onChange: () => drawTotal() });
    const drawTotal = () => { total.textContent = `Total: ${fmt(sum(counts.get()))} cans`; };
    drawTotal();
    const notes = notesBox(entry?.notes);
    const saveBtn = h('button', { type: 'submit', class: 'btn btn-primary btn-block btn-save' }, entry ? 'Save changes' : 'Save batch');

    const form = h('form', {
      class: 'form',
      oninput: () => { S.dirty = true; },
      onsubmit: async (ev) => {
        ev.preventDefault();
        showError(err, '');
        const items = counts.get();
        if (!batchNo.value.trim()) return showError(err, 'Enter the batch number');
        if (!mfg.value || !exp.value) return showError(err, 'Choose the manufacturing and expiry dates');
        if (sum(items) === 0) return showError(err, 'Enter the cans received');
        const payload = { type: 'in', date: date.value, batchNo: batchNo.value, mfgDate: mfg.value, expiryDate: exp.value, items, notes: notes.value };
        saveBtn.disabled = true;
        try {
          const r = await saveWithConfirm(entry ? 'PUT' : 'POST', entry ? `/entries/${entry.id}` : '/entries', payload);
          if (!r) return;
          savedScreen({
            title: entry ? 'Changes saved' : 'Batch saved',
            lines: [`Batch ${r.entry.batchNo} · ${fmt(r.entry.total)} cans`, itemsLine(r.entry.items), stockAfter(r.stock)],
            actions: entry
              ? [{ label: 'Done', run: () => go(`#/entry/${entry.id}`) }]
              : [{ label: 'Home', run: () => go('#/') }, { label: 'Add another batch', run: () => render() }],
          });
        } catch (e) { showError(err, e.message); } finally { saveBtn.disabled = false; }
      },
    },
    err,
    h('section', { class: 'card' },
      field('Batch number', batchNo),
      h('div', { class: 'two' }, field('Date received', date), field('Manufactured on', mfg)),
      field('Expiry date', exp, months > 0 ? `Filled in automatically (${months} months) — change it if needed` : null)),
    h('section', { class: 'card' },
      h('h2', null, 'Cans received'),
      counts.el, total),
    h('details', { class: 'card more', open: Boolean(entry?.notes) }, h('summary', null, 'Add a note'), notes),
    h('div', { class: 'save-bar' }, saveBtn));
    return h('div', null, pageHead(entry ? `Edit batch ${entry.batchNo}` : 'Add batch', entry ? `#/entry/${entry.id}` : '#/'), form);
  }

  function stockAfter(stock) {
    return h('div', { class: 'stock-after' }, h('span', { class: 'muted' }, 'Stock now:'),
      flavours().map((f) => flavourTag(f, `${f.name} ${fmt(stock[f.code])}`)));
  }

  // ---------------------------------------------------------------- shipment out

  const PARTY_LABEL = {
    website: 'Customer / order name', amazon: 'Customer / order name', distributor: 'Distributor name',
    instamart: 'Instamart warehouse / store', blinkit: 'Blinkit warehouse / store', horeca: 'Cafe / restaurant name',
    modern_retail: 'Store name', other_b2b: 'Customer name', sample_distributor: 'Distributor name',
    sample_event: 'Event name', sample_influencer: 'Influencer name', sample_other: 'Who are the samples for?',
    transfer: 'Warehouse name', writeoff: 'Party (optional)',
  };

  function defaultSplit(size) {
    const z = zero();
    const n = flavours().length;
    if (size % n === 0) for (const f of flavours()) z[f.code] = size / n;
    return z;
  }

  function makeLine(data, onRemove, onChange) {
    const st = {
      kind: data.kind,
      size: data.size,
      mode: data.mode || 'single',
      flavour: data.flavour || null,
      packs: data.packs || 1,
      perPack: data.perPack ? { ...zero(), ...data.perPack } : defaultSplit(data.size),
      cans: data.cans ? { ...zero(), ...data.cans } : zero(),
    };
    const body = h('div', { class: 'line-body' });
    const result = h('div', { class: 'line-result' });

    function items() {
      const out = zero();
      if (st.kind === 'loose') return { ...st.cans };
      if (st.mode === 'single') { if (st.flavour) out[st.flavour] = st.size * st.packs; return out; }
      for (const f of flavours()) out[f.code] = st.perPack[f.code] * st.packs;
      return out;
    }
    function error() {
      if (st.kind === 'loose') return sum(st.cans) ? null : 'enter some cans';
      if (st.packs < 1) return 'enter the number of packs';
      if (st.mode === 'single' && !st.flavour) return 'choose the flavour';
      if (st.mode === 'assorted' && sum(st.perPack) !== st.size) return `the cans in each ${st.size}-pack must add up to ${st.size}`;
      return null;
    }
    function update() {
      const it = items();
      const e = error();
      result.className = `line-result${e ? ' bad' : ''}`;
      result.textContent = e ? `Still needed: ${e}` : `= ${fmt(sum(it))} cans`;
      onChange();
    }
    function build() {
      if (st.kind === 'loose') {
        const fc = flavourCounts({ values: st.cans, quick: [6, 24], onChange: () => { st.cans = fc.get(); update(); } });
        fill(body, fc.el);
      } else {
        const modeBtn = (m, label) => h('button', {
          type: 'button', class: 'seg', 'aria-pressed': String(st.mode === m),
          onclick: () => { st.mode = m; S.dirty = true; build(); },
        }, label);
        const packs = stepper({ value: st.packs, label: 'packs', quick: [5, 10], onChange: (n) => { st.packs = n; update(); } });
        const parts = [h('div', { class: 'segs' }, modeBtn('single', 'One flavour'), modeBtn('assorted', 'Assorted'))];
        if (st.mode === 'single') {
          parts.push(h('p', { class: 'label' }, 'Flavour'),
            h('div', { class: 'flav-pick' }, flavours().map((f) => h('button', {
              type: 'button', class: 'flav-btn', style: { '--fc': f.colour }, 'aria-pressed': String(st.flavour === f.code),
              onclick: (ev) => {
                st.flavour = f.code; S.dirty = true;
                for (const b of ev.currentTarget.parentNode.children) b.setAttribute('aria-pressed', String(b === ev.currentTarget));
                update();
              },
            }, h('i', { class: 'swatch' }), f.name))));
          parts.push(h('p', { class: 'label' }, 'How many packs?'), packs.el);
        } else {
          const fill = h('p', { class: 'fill' });
          const drawFill = () => {
            const n = sum(st.perPack);
            fill.className = `fill${n === st.size ? ' ok' : ' bad'}`;
            fill.textContent = n === st.size ? `${n} of ${st.size} cans ✓` : `${n} of ${st.size} cans — ${n < st.size ? `add ${st.size - n}` : `remove ${n - st.size}`}`;
          };
          const per = flavourCounts({ values: st.perPack, onChange: () => { st.perPack = per.get(); drawFill(); update(); } });
          drawFill();
          parts.push(h('p', { class: 'label' }, 'How many packs?'), packs.el,
            h('p', { class: 'label' }, `Cans of each flavour in ONE ${st.size}-pack`), per.el, fill);
        }
        fill(body, ...parts);
      }
      update();
    }
    const el = h('div', { class: 'line-card' },
      h('div', { class: 'line-head' },
        h('b', null, st.kind === 'loose' ? 'Loose cans' : `${st.size}-pack`),
        h('button', { type: 'button', class: 'line-x', 'aria-label': 'Remove this line', onclick: onRemove }, 'Remove')),
      body, result);
    build();
    return {
      el, items, error,
      get: () => {
        if (st.kind === 'loose') return { kind: 'loose', cans: st.cans };
        if (st.mode === 'single') return { kind: 'pack', size: st.size, mode: 'single', flavour: st.flavour, packs: st.packs };
        return { kind: 'pack', size: st.size, mode: 'assorted', packs: st.packs, perPack: st.perPack };
      },
    };
  }

  function linesEditor(initial, onChange) {
    const lines = [];
    const list = h('div', { class: 'line-list' });
    const empty = h('p', { class: 'muted' }, 'Tap a button below to add loose cans or packs.');
    const changed = () => { empty.hidden = lines.length > 0; onChange(); };
    function add(data, scroll) {
      const line = makeLine(data, () => {
        lines.splice(lines.indexOf(line), 1);
        line.el.remove();
        S.dirty = true;
        changed();
      }, changed);
      lines.push(line);
      list.append(line.el);
      if (scroll) { S.dirty = true; line.el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      changed();
    }
    const el = h('div', null, list, empty,
      h('div', { class: 'add-bar' },
        h('button', { type: 'button', class: 'add-btn', onclick: () => add({ kind: 'loose' }, true) }, '+ Loose cans'),
        S.cfg.packSizes.map((s) => h('button', { type: 'button', class: 'add-btn', onclick: () => add({ kind: 'pack', size: s }, true) }, `+ ${s}-pack`))));
    for (const l of initial) add(l, false);
    return {
      el,
      count: () => lines.length,
      get: () => lines.map((l) => l.get()),
      items: () => lines.reduce((acc, l) => { const it = l.items(); for (const f of flavours()) acc[f.code] += it[f.code]; return acc; }, zero()),
      errors: () => lines.map((l, i) => (l.error() ? `Line ${i + 1}: ${l.error()}` : null)).filter(Boolean),
    };
  }

  function channelSelect(value) {
    return select([
      { value: '', label: 'Choose…' },
      ...S.cfg.categories.map((c) => ({ group: c.name.toUpperCase(), options: c.channels.map((ch) => ({ value: ch.code, label: ch.name })) })),
    ], value, 'field big-select');
  }

  async function viewShip(entry = null) {
    const today = localDay();
    const err = errorBox();
    const stockNow = await currentStock();
    // When editing, this entry's own cans are already out of stock; add them back for the preview.
    const available = stockNow ? { ...stockNow } : null;
    if (available && entry) for (const f of flavours()) available[f.code] += entry.items[f.code];

    const channel = channelSelect(entry?.channel || '');
    const partyLabel = h('span', { class: 'fld-label' }, 'Party name');
    const party = partyPicker({ value: entry?.party || '', channel: () => channel.value });
    const syncParty = () => { partyLabel.textContent = PARTY_LABEL[channel.value] || 'Party name'; party.refresh(); };
    channel.addEventListener('change', syncParty);
    syncParty();

    const date = dateInput(entry?.date || today, { max: today });
    const refNo = h('input', { type: 'text', class: 'field', value: entry?.refNo || '', maxlength: '80', autocapitalize: 'characters' });
    const courier = select([{ value: '', label: '— none —' }, ...S.cfg.couriers.map((c) => ({ value: c, label: c }))], entry?.courier || '');
    if (entry?.courier && !S.cfg.couriers.includes(entry.courier)) courier.append(h('option', { value: entry.courier, selected: true }, entry.courier));
    const notes = notesBox(entry?.notes);

    const totals = h('div', { class: 'ship-totals' });
    let lines = null;
    lines = linesEditor(entry ? (entry.lines || [{ kind: 'loose', cans: entry.items }]) : [], () => drawTotals());
    function drawTotals() {
      if (!lines) return; // still being built
      const it = lines.items();
      const t = sum(it);
      fill(totals, 
        h('div', { class: 'tot-main' }, h('span', null, 'Total going out'), h('b', null, `${fmt(t)} cans`)),
        t ? h('div', { class: 'tot-rows' }, flavours().filter((f) => it[f.code]).map((f) => {
          const left = available ? available[f.code] - it[f.code] : null;
          return h('div', { class: `tot-row${left !== null && left < 0 ? ' short' : ''}`, style: { '--fc': f.colour } },
            h('i', { class: 'swatch' }), h('span', null, f.name), h('b', null, fmt(it[f.code])),
            left !== null ? h('small', null, left < 0 ? `only ${fmt(available[f.code])} in stock` : `${fmt(left)} left`) : null);
        })) : null);
    }

    const saveBtn = h('button', { type: 'submit', class: 'btn btn-primary btn-block btn-save' }, entry ? 'Save changes' : 'Save shipment');
    const form = h('form', {
      class: 'form',
      oninput: () => { S.dirty = true; },
      onsubmit: async (ev) => {
        ev.preventDefault();
        showError(err, '');
        if (!channel.value) return showError(err, 'Choose where the stock is going');
        if (!party.get() && channel.value !== 'writeoff') return showError(err, `Enter the ${PARTY_LABEL[channel.value].toLowerCase()}`);
        if (!lines.count()) return showError(err, 'Add the cans or packs going out');
        const problems = lines.errors();
        if (problems.length) return showError(err, problems.join('. '));
        const payload = {
          type: 'out', date: date.value, channel: channel.value, party: party.get(), lines: lines.get(),
          refNo: refNo.value, courier: courier.value, notes: notes.value,
        };
        saveBtn.disabled = true;
        try {
          const r = await saveWithConfirm(entry ? 'PUT' : 'POST', entry ? `/entries/${entry.id}` : '/entries', payload);
          if (!r) return;
          savedScreen({
            title: entry ? 'Changes saved' : 'Shipment saved',
            lines: [`${r.entry.channelName}${r.entry.party ? ` · ${r.entry.party}` : ''}`,
              h('p', { class: 'big-num' }, `${fmt(r.entry.total)} cans`), itemsLine(r.entry.items), stockAfter(r.stock)],
            actions: entry
              ? [{ label: 'Done', run: () => go(`#/entry/${entry.id}`) }]
              : [{ label: 'Home', run: () => go('#/') }, { label: 'Add another shipment', run: () => render() }],
          });
        } catch (e) { showError(err, e.message); } finally { saveBtn.disabled = false; }
      },
    },
    err,
    h('section', { class: 'card' },
      h('h2', null, '1. Where is it going?'),
      channel,
      h('label', { class: 'fld' }, partyLabel, party.el)),
    h('section', { class: 'card' },
      h('h2', null, '2. What is going out?'),
      lines.el),
    h('section', { class: 'card' },
      h('h2', null, '3. Date'),
      date,
      h('details', { class: 'more', open: Boolean(entry && (entry.refNo || entry.courier || entry.notes)) },
        h('summary', null, 'Order no, courier, note (optional)'),
        field('Order / invoice / PO / challan no', refNo),
        field('Courier', courier),
        field('Note', notes))),
    h('div', { class: 'save-bar sticky' }, totals, saveBtn));
    drawTotals();
    return h('div', null, pageHead(entry ? `Edit shipment #${entry.id}` : 'Add shipment', entry ? `#/entry/${entry.id}` : '#/'), form);
  }

  // ---------------------------------------------------------------- return

  async function viewReturn(entry = null) {
    const today = localDay();
    const err = errorBox();
    const date = dateInput(entry?.date || today, { max: today });
    const party = partyPicker({ value: entry?.party || '', placeholder: 'Who sent the cans back?' });
    const reason = select([{ value: '', label: 'Choose…' }, ...S.cfg.returnReasons.map((r) => ({ value: r, label: r }))], entry?.reason || '', 'field big-select');
    if (entry?.reason && !S.cfg.returnReasons.includes(entry.reason)) reason.append(h('option', { value: entry.reason, selected: true }, entry.reason));
    const total = h('div', { class: 'total-line' });
    const counts = flavourCounts({ values: entry?.items, quick: [6, 24], onChange: () => drawTotal() });
    const drawTotal = () => { total.textContent = `Total: ${fmt(sum(counts.get()))} cans`; };
    drawTotal();
    const notes = notesBox(entry?.notes);
    const saveBtn = h('button', { type: 'submit', class: 'btn btn-primary btn-block btn-save' }, entry ? 'Save changes' : 'Save return');
    const form = h('form', {
      class: 'form',
      oninput: () => { S.dirty = true; },
      onsubmit: async (ev) => {
        ev.preventDefault();
        showError(err, '');
        const items = counts.get();
        if (!party.get()) return showError(err, 'Enter who returned the cans');
        if (!reason.value) return showError(err, 'Choose a reason');
        if (!sum(items)) return showError(err, 'Enter the cans returned');
        saveBtn.disabled = true;
        try {
          const r = await saveWithConfirm(entry ? 'PUT' : 'POST', entry ? `/entries/${entry.id}` : '/entries',
            { type: 'return', date: date.value, party: party.get(), reason: reason.value, items, notes: notes.value });
          if (!r) return;
          savedScreen({
            title: entry ? 'Changes saved' : 'Return saved',
            lines: [`${fmt(r.entry.total)} cans back from ${r.entry.party}`, itemsLine(r.entry.items), stockAfter(r.stock)],
            actions: entry
              ? [{ label: 'Done', run: () => go(`#/entry/${entry.id}`) }]
              : [{ label: 'Home', run: () => go('#/') }, { label: 'Add another return', run: () => render() }],
          });
        } catch (e) { showError(err, e.message); } finally { saveBtn.disabled = false; }
      },
    },
    err,
    h('section', { class: 'card' },
      h('label', { class: 'fld' }, h('span', { class: 'fld-label' }, 'Returned by'), party.el),
      field('Reason', reason),
      field('Date', date)),
    h('section', { class: 'card' }, h('h2', null, 'Cans returned'), counts.el, total),
    h('details', { class: 'card more', open: Boolean(entry?.notes) }, h('summary', null, 'Add a note'), notes),
    h('div', { class: 'save-bar' }, saveBtn));
    return h('div', null, pageHead(entry ? `Edit return #${entry.id}` : 'Add return', entry ? `#/entry/${entry.id}` : '#/', entry ? null : 'Cans coming back into the warehouse'), form);
  }

  // ---------------------------------------------------------------- physical count

  function countResult(c) {
    return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl count-tbl' },
      h('thead', null, h('tr', null, h('th', null, 'Flavour'), h('th', { class: 'num' }, 'Counted'), h('th', { class: 'num' }, 'In app'), h('th', { class: 'num' }, 'Result'))),
      h('tbody', null, flavours().map((f) => {
        const d = c.diff[f.code];
        return h('tr', null,
          h('td', null, flavourTag(f, f.name.split(' ')[0])),
          h('td', { class: 'num' }, fmt(c.counted[f.code])),
          h('td', { class: 'num' }, fmt(c.calculated[f.code])),
          h('td', { class: `num diff ${d === 0 ? 'ok' : 'bad'}` }, d === 0 ? '✓ Matches' : d < 0 ? `${fmt(-d)} missing` : `${fmt(d)} extra`));
      }))));
  }

  async function viewCount() {
    const today = localDay();
    const err = errorBox();
    const date = dateInput(today, { max: today });
    const counts = flavourCounts({ quick: [24, 240] });
    const notes = notesBox('');
    const saveBtn = h('button', { type: 'submit', class: 'btn btn-primary btn-block btn-save' }, 'Check my count');
    const recent = h('div');
    api('GET', '/counts').then((list) => {
      if (!list.length) return;
      fill(recent, h('section', { class: 'card' }, h('h2', null, 'Earlier counts'),
        list.slice(0, 5).map((c) => h('div', { class: 'count-row' },
          h('div', null, h('b', null, fmtDate(c.date)), h('span', { class: 'muted' }, ` · ${c.byName || ''}`)),
          h('div', { class: 'items-line' }, flavours().map((f) => flavourTag(f, `${c.diff[f.code] === 0 ? '✓' : (c.diff[f.code] > 0 ? '+' : '') + fmt(c.diff[f.code])}`)))))));
    }).catch(() => {});
    const form = h('form', {
      class: 'form',
      oninput: () => { S.dirty = true; },
      onsubmit: async (ev) => {
        ev.preventDefault();
        showError(err, '');
        saveBtn.disabled = true;
        try {
          const r = await api('POST', '/counts', { date: date.value, counted: counts.get(), notes: notes.value });
          const c = r.count;
          const allOk = flavours().every((f) => c.diff[f.code] === 0);
          savedScreen({
            title: allOk ? 'Count saved — all matches' : 'Count saved',
            lines: [countResult(c), allOk ? null : h('p', { class: 'muted' }, 'The admin can see this difference. Re-count if you think you made a mistake.')],
            actions: [{ label: 'Home', run: () => go('#/') }, { label: 'Count again', run: () => render() }],
          });
        } catch (e) { showError(err, e.message); } finally { saveBtn.disabled = false; }
      },
    },
    err,
    h('section', { class: 'card' },
      h('p', null, 'Count the full cans in the warehouse and enter the number for each flavour. The app will show if anything is different.'),
      field('Date of count', date)),
    h('section', { class: 'card' }, h('h2', null, 'Cans counted'), counts.el),
    h('details', { class: 'card more' }, h('summary', null, 'Add a note'), notes),
    h('div', { class: 'save-bar' }, saveBtn),
    recent);
    return h('div', null, pageHead('Count stock', '#/', 'End-of-day physical count'), form);
  }

  // ---------------------------------------------------------------- stock dashboard

  const catColour = (s) => S.cfg.categories.find((c) => c.code === s.category)?.colour;
  function splitBar(split, colourOf = catColour, unit = 'cans') {
    const total = split.reduce((t, s) => t + s.total, 0);
    if (!total) return h('p', { class: 'muted' }, 'Nothing went out in this period.');
    return h('div', { class: 'split' },
      h('div', { class: 'split-bar', role: 'img', 'aria-label': split.filter((s) => s.total).map((s) => `${s.name} ${s.pct}%`).join(', ') },
        split.filter((s) => s.total).map((s) => h('span', {
          class: 'seg-fill', title: `${s.name}: ${fmt(s.total)} ${unit} (${s.pct}%)`,
          style: { '--w': `${(s.total / total) * 100}%`, '--c': colourOf(s) },
        }))),
      h('table', { class: 'tbl legend-tbl' },
        h('tbody', null, split.map((s) => h('tr', { class: s.total ? '' : 'zero' },
          h('td', null, h('span', { class: 'ftag', style: { '--fc': colourOf(s) } }, h('i', { class: 'dot sq' }), s.name)),
          h('td', { class: 'num' }, `${fmt(s.total)} ${unit}`),
          h('td', { class: 'num muted' }, `${s.pct}%`))))));
  }

  function channelTable(rows) {
    if (!rows.length) return null;
    return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, 'Channel'), flavours().map((f) => h('th', { class: 'num' }, flavourTag(f, f.name.split(' ')[0]))), h('th', { class: 'num' }, 'Total'))),
      h('tbody', null, rows.map((r) => h('tr', null,
        h('td', null, r.name),
        flavours().map((f) => h('td', { class: 'num' }, r.items[f.code] ? fmt(r.items[f.code]) : '–')),
        h('td', { class: 'num' }, h('b', null, fmt(r.total))))))));
  }

  function outPanel(o) {
    const samples = o.split.find((s) => s.category === 'samples');
    return h('div', null,
      h('div', { class: 'out-head' }, h('span', { class: 'big-num' }, fmt(o.total)), h('span', { class: 'muted' }, ' cans out')),
      o.total ? itemsLine(o.byFlavour) : null,
      o.total ? h('h3', null, 'Sales vs B2B vs samples') : null,
      splitBar(o.split),
      samples?.total ? h('p', { class: 'note' }, `Free samples: ${fmt(samples.total)} cans (${samples.pct}% of everything that went out).`) : null,
      o.byChannel.length ? h('h3', null, 'By channel') : null,
      channelTable(o.byChannel),
      sum(o.returns) ? h('p', { class: 'muted' }, `Returns in this period: ${fmt(sum(o.returns))} cans`) : null);
  }

  function statusBadge(b) {
    const map = {
      expired: ['Expired', 'st-crit'], near: [`Expires in ${b.daysLeft} day${b.daysLeft === 1 ? '' : 's'}`, 'st-warn'],
      used: ['Used up (est.)', 'st-none'], ok: [`${b.daysLeft} days left`, 'st-ok'],
    };
    const [text, cls] = map[b.status];
    return h('span', { class: `badge ${cls}` }, b.status === 'expired' || b.status === 'near' ? '⚠ ' : '', text);
  }

  function batchCards(batches) {
    if (!batches.length) return h('p', { class: 'muted' }, 'No batches yet.');
    return h('div', { class: 'batch-list' }, batches.map((b) => h('a', { href: `#/entry/${b.id}`, class: `batch-card ${b.status}` },
      h('div', { class: 'batch-top' }, h('b', null, b.batchNo), statusBadge(b)),
      h('div', { class: 'muted small' }, `Received ${fmtDate(b.date)} · Made ${fmtDate(b.mfgDate)} · Expires ${fmtDate(b.expiryDate)}`),
      h('table', { class: 'tbl mini' },
        h('thead', null, h('tr', null, h('th', null, ''), flavours().map((f) => h('th', { class: 'num' }, flavourTag(f, f.name.split(' ')[0]))), h('th', { class: 'num' }, 'Total'))),
        h('tbody', null,
          h('tr', null, h('td', null, 'Received'), flavours().map((f) => h('td', { class: 'num' }, fmt(b.received[f.code]))), h('td', { class: 'num' }, fmt(b.receivedTotal))),
          h('tr', null, h('td', null, 'Left (est.)'), flavours().map((f) => h('td', { class: 'num' }, fmt(b.left[f.code]))), h('td', { class: 'num' }, h('b', null, fmt(b.leftTotal)))))))));
  }

  async function viewStock() {
    const [d, b] = await Promise.all([api('GET', '/dashboard'), api('GET', '/batches')]);
    const low = new Map(d.lowStock.map((l) => [l.flavour, l]));
    const cards = h('div', { class: 'stock-cards' },
      flavours().map((f) => {
        const l = low.get(f.code);
        return h('div', { class: `stock-card${l ? ' low' : ''}`, style: { '--fc': f.colour } },
          h('div', { class: 'sc-name' }, h('i', { class: 'swatch' }), f.name),
          h('div', { class: 'sc-num' }, fmt(d.stock[f.code])),
          h('div', { class: 'sc-sub' }, `cans · about ${fmt(Math.floor(Math.max(0, d.stock[f.code]) / 24))} cases of 24`),
          l ? h('div', { class: 'sc-low' }, `⚠ Low stock — below ${fmt(l.threshold)}`) : null);
      }),
      h('div', { class: 'stock-card total' },
        h('div', { class: 'sc-name' }, 'All flavours'),
        h('div', { class: 'sc-num' }, fmt(d.total)),
        h('div', { class: 'sc-sub' }, `cans · ${fmt(d.total * 0.25)} litres`)));

    let period = 'today';
    const outBox = h('div');
    const segBtns = {};
    const drawOut = () => {
      for (const [k, btn] of Object.entries(segBtns)) btn.setAttribute('aria-pressed', String(k === period));
      fill(outBox, outPanel(period === 'today' ? d.todayOut : d.monthOut));
    };
    segBtns.today = h('button', { type: 'button', class: 'seg', onclick: () => { period = 'today'; drawOut(); } }, 'Today');
    segBtns.month = h('button', { type: 'button', class: 'seg', onclick: () => { period = 'month'; drawOut(); } }, 'This month');
    drawOut();

    const alerts = [];
    for (const l of d.lowStock) {
      const f = flavours().find((x) => x.code === l.flavour);
      alerts.push(h('div', { class: 'alert alert-crit' }, `⚠ ${f.name} is low: ${fmt(l.stock)} cans (alert below ${fmt(l.threshold)})`));
    }
    for (const x of d.expiring) {
      alerts.push(h('div', { class: 'alert alert-warn' }, x.status === 'expired'
        ? `⚠ Batch ${x.batchNo} has expired (${fmtDate(x.expiryDate)}) — about ${fmt(x.leftTotal)} cans may still be in stock`
        : `⚠ Batch ${x.batchNo} expires in ${x.daysLeft} days (${fmtDate(x.expiryDate)}) — about ${fmt(x.leftTotal)} cans left`));
    }

    const lc = d.lastCount;
    return h('div', { class: 'wide' },
      pageHead('Stock'),
      cards,
      alerts.length ? h('div', { class: 'alerts' }, alerts) : null,
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, 'Cans out'), h('div', { class: 'segs' }, segBtns.today, segBtns.month)),
        outBox),
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, 'Batches'),
          h('a', { class: 'btn btn-ghost btn-sm', href: '/api/export/batches.csv', download: '' }, 'Export')),
        h('p', { class: 'muted small' }, `"Left" is an estimate: shipments don't record a batch, so the app assumes the batch that expires first goes out first. Warning shows ${b.nearExpiryDays} days before expiry.`),
        batchCards(b.batches)),
      lc ? h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, `Last stock count · ${fmtDate(lc.date)}`), h('a', { href: '#/count', class: 'btn btn-ghost btn-sm' }, 'Count now')),
        h('p', { class: 'muted small' }, `By ${lc.byName || '—'}`), countResult(lc)) : null,
      h('div', { class: 'link-row' },
        h('a', { href: '#/history', class: 'btn btn-ghost' }, 'History'),
        h('a', { href: '#/reports', class: 'btn btn-ghost' }, 'Monthly report')));
  }

  // ---------------------------------------------------------------- history

  function entryTitle(e) {
    if (e.type === 'in') return `Batch ${e.batchNo}`;
    if (e.type === 'return') return `Return · ${e.party}`;
    return `${e.channelName}${e.party ? ` · ${e.party}` : ''}`;
  }

  function entryCard(e) {
    return h('a', { href: `#/entry/${e.id}`, class: `entry-card t-${e.type}${e.deletedAt ? ' deleted' : ''}` },
      h('div', { class: 'ec-top' },
        h('span', { class: `type-pill t-${e.type}` }, TYPE_LABEL[e.type]),
        h('span', { class: 'muted small' }, fmtDate(e.date)),
        e.updatedAt ? h('span', { class: 'badge st-none' }, 'edited') : null,
        e.deletedAt ? h('span', { class: 'badge st-crit' }, 'deleted') : null),
      h('div', { class: 'ec-title' }, entryTitle(e)),
      h('div', { class: 'ec-bottom' }, itemsLine(e.items),
        h('b', { class: 'ec-total' }, `${e.type === 'out' ? '−' : '+'}${fmt(e.total)}`)),
      h('div', { class: 'muted small' }, `by ${e.createdByName || '—'}${e.refNo ? ` · ${e.refNo}` : ''}`));
  }

  function historyQuery(f) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v === true ? '1' : v);
    return p.toString();
  }

  async function viewHistory() {
    const today = localDay();
    S.hist ??= { from: addDays(today, -30), to: today, type: '', flavour: '', channel: '', party: '', deleted: false };
    const f = S.hist;
    const from = dateInput(f.from); const to = dateInput(f.to);
    from.required = false; to.required = false;
    const type = select([{ value: '', label: 'All entries' }, { value: 'out', label: 'Shipments out' }, { value: 'in', label: 'Batches in' }, { value: 'return', label: 'Returns' }], f.type);
    const flav = select([{ value: '', label: 'All flavours' }, ...flavours().map((x) => ({ value: x.code, label: x.name }))], f.flavour);
    const chan = select([
      { value: '', label: 'All channels' },
      ...S.cfg.categories.map((c) => ({ group: c.name.toUpperCase(), options: [{ value: `cat:${c.code}`, label: `All ${c.name}` }, ...c.channels.map((ch) => ({ value: ch.code, label: ch.name }))] })),
    ], f.channel);
    const party = h('input', { type: 'search', class: 'field', value: f.party, placeholder: 'Any party', list: 'party-list' });
    const partyList = h('datalist', { id: 'party-list' });
    api('GET', '/parties').then((ps) => fill(partyList, ...ps.map((p) => h('option', { value: p.name })))).catch(() => {});
    const delBox = isAdmin() ? h('input', { type: 'checkbox', checked: f.deleted }) : null;

    const out = h('div');
    const exportBtn = h('a', { class: 'btn btn-ghost btn-sm', download: '' }, 'Export to Excel (CSV)');

    function params() {
      const p = { from: f.from, to: f.to, type: f.type, flavour: f.flavour, party: f.party, deleted: f.deleted };
      if (f.channel.startsWith('cat:')) p.category = f.channel.slice(4); else p.channel = f.channel;
      return p;
    }

    let seq = 0;
    async function load() {
      Object.assign(f, {
        from: from.value, to: to.value, type: type.value, flavour: flav.value, channel: chan.value,
        party: party.value.trim(), deleted: delBox ? delBox.checked : false,
      });
      const q = historyQuery(params());
      exportBtn.href = `/api/export/entries.csv?${q}`;
      const mine = ++seq;
      fill(out, h('p', { class: 'loading' }, 'Loading…'));
      try {
        const r = await api('GET', `/entries?${q}`);
        if (mine !== seq) return;
        const tot = { in: 0, out: 0, return: 0 };
        for (const e of r.entries) tot[e.type] += e.total;
        fill(out, 
          h('p', { class: 'hist-sum' }, `${fmt(r.entries.length)} entries · out ${fmt(tot.out)} cans · in ${fmt(tot.in)} · returns ${fmt(tot.return)}`),
          r.truncated ? h('p', { class: 'note' }, 'Showing the latest 500. Narrow the dates to see older ones — the export has everything.') : null,
          r.entries.length ? h('div', { class: 'entry-list' }, r.entries.map(entryCard)) : h('p', { class: 'muted' }, 'Nothing matches these filters.'));
      } catch (e) {
        if (mine === seq) fill(out, h('div', { class: 'form-error' }, e.message));
      }
    }

    let timer;
    const filters = h('details', { class: 'card filters', open: window.matchMedia('(min-width: 720px)').matches },
      h('summary', null, 'Filters'),
      h('div', { class: 'filter-grid' },
        field('From', from), field('To', to), field('Type', type), field('Flavour', flav), field('Channel', chan),
        field('Party', party), partyList,
        delBox ? h('label', { class: 'check' }, delBox, ' Show deleted entries') : null),
      h('div', { class: 'quick-dates' },
        h('button', { type: 'button', class: 'chip', onclick: () => { from.value = today; to.value = today; load(); } }, 'Today'),
        h('button', { type: 'button', class: 'chip', onclick: () => { from.value = `${today.slice(0, 7)}-01`; to.value = today; load(); } }, 'This month'),
        h('button', { type: 'button', class: 'chip', onclick: () => { from.value = addDays(today, -30); to.value = today; load(); } }, 'Last 30 days'),
        h('button', { type: 'button', class: 'chip', onclick: () => { from.value = ''; to.value = ''; load(); } }, 'All time')));
    filters.addEventListener('change', load);
    party.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 350); });
    load();
    return h('div', { class: 'wide' }, pageHead('History'), filters,
      h('div', { class: 'card-head' }, h('span'), exportBtn), out);
  }

  // ---------------------------------------------------------------- one entry

  async function viewEntry(id) {
    const { entry: e, history } = await api('GET', `/entries/${encodeURIComponent(id)}`);
    const row = (k, v) => (v ? [h('dt', null, k), h('dd', null, v)] : null);
    const actions = e.canEdit ? h('div', { class: 'link-row' },
      h('a', { href: `#/edit/${e.id}`, class: 'btn btn-primary' }, 'Edit'),
      h('button', {
        type: 'button', class: 'btn btn-danger-ghost',
        onclick: async () => {
          const ok = await modal({ title: 'Delete this entry?', body: h('p', null, `${TYPE_LABEL[e.type]}: ${entryTitle(e)}, ${fmt(e.total)} cans. The stock will change. A record of the deletion is kept.`), ok: 'Delete', danger: true });
          if (!ok) return;
          try {
            const r = await saveWithConfirm('POST', `/entries/${e.id}/delete`, {});
            if (!r) return;
            toast('Deleted');
            go('#/history');
          } catch (err) { modal({ title: 'Could not delete', body: h('p', null, err.message), cancel: null }); }
        },
      }, 'Delete')) : null;
    return h('div', null,
      pageHead(`${TYPE_LABEL[e.type]} #${e.id}`, '#/history'),
      e.deletedAt ? h('div', { class: 'alert alert-crit' }, `Deleted by ${e.deletedByName} on ${fmtWhen(e.deletedAt)}`) : null,
      h('section', { class: 'card' },
        h('div', { class: 'ec-title big' }, entryTitle(e)),
        h('div', { class: 'big-num' }, `${e.type === 'out' ? '−' : '+'}${fmt(e.total)} cans`),
        itemsLine(e.items),
        h('dl', { class: 'dl' },
          row('Date', fmtDate(e.date)),
          row('Channel', e.channelName),
          row('Party', e.party),
          row('Packs', e.packText),
          row('Batch number', e.batchNo),
          row('Manufactured', fmtDate(e.mfgDate)),
          row('Expiry', fmtDate(e.expiryDate)),
          row('Reason', e.reason),
          row('Order / ref no', e.refNo),
          row('Courier', e.courier),
          row('Notes', e.notes),
          row('Entered by', `${e.createdByName} · ${fmtWhen(e.createdAt)}`),
          row('Last edited', e.updatedAt ? `${e.updatedByName} · ${fmtWhen(e.updatedAt)}` : null))),
      actions,
      !e.canEdit && !e.deletedAt ? h('p', { class: 'muted small' }, 'Need to change this? Ask the admin.') : null,
      h('section', { class: 'card' }, h('h2', null, 'Change record'),
        h('ol', { class: 'log' }, history.map((x) => h('li', null,
          h('div', { class: 'muted small' }, `${fmtWhen(x.at)} · ${x.userName || '—'}`),
          h('div', null, x.summary))))));
  }

  async function viewEdit(id) {
    const { entry } = await api('GET', `/entries/${encodeURIComponent(id)}`);
    if (!entry.canEdit) return h('div', null, pageHead('Edit', `#/entry/${id}`), h('p', null, 'You can’t change this entry. Ask the admin.'));
    if (entry.type === 'in') return viewBatch(entry);
    if (entry.type === 'out') return viewShip(entry);
    return viewReturn(entry);
  }

  // ---------------------------------------------------------------- monthly report

  async function viewReports(arg) {
    const now = localDay().slice(0, 7);
    const month = /^\d{4}-\d{2}$/.test(arg || '') ? arg : now;
    const months = [];
    for (let i = 0; i < 36; i += 1) {
      const d = new Date(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 - i, 1);
      months.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
    }
    const pick = select(months.map((m) => ({ value: m, label: fmtMonth(m) })), month, 'field big-select');
    pick.addEventListener('change', () => go(`#/reports/${pick.value}`));
    const [s, counts] = await Promise.all([api('GET', `/summary?month=${month}`), api('GET', '/counts')]);

    const r = (label, items, cls = '', sign = '') => h('tr', { class: cls },
      h('td', null, label),
      flavours().map((f) => h('td', { class: 'num' }, items[f.code] ? `${sign}${fmt(items[f.code])}` : (cls.includes('strong') ? fmt(items[f.code]) : '–'))),
      h('td', { class: 'num' }, h('b', null, `${sum(items) ? sign : ''}${fmt(sum(items))}`)));

    const monthCounts = counts.filter((c) => c.date.startsWith(month));
    return h('div', { class: 'wide' },
      pageHead('Monthly summary', '#/stock'),
      h('div', { class: 'card-head' }, pick,
        h('a', { class: 'btn btn-ghost btn-sm', href: `/api/export/summary.csv?month=${month}`, download: '' }, 'Export to Excel (CSV)')),
      h('section', { class: 'card' },
        h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl summary' },
          h('thead', null, h('tr', null, h('th', null, fmtMonth(month)), flavours().map((f) => h('th', { class: 'num' }, flavourTag(f, f.name.split(' ')[0]))), h('th', { class: 'num' }, 'Total'))),
          h('tbody', null,
            r(`Opening stock · ${fmtDate(s.from)}`, s.opening, 'strong'),
            r('Cans in (batches)', s.received, 'plus', '+'),
            r('Returns', s.returns, 'plus', '+'),
            s.byChannel.map((c) => r(`Out · ${c.name}`, c.items, 'minus', '−')),
            r('Total out', s.out, 'minus sub', '−'),
            r(s.to > localDay() ? `Closing stock · to date (${fmtDate(localDay())})` : `Closing stock · ${fmtDate(s.to)}`, s.closing, 'strong'))))),
      h('section', { class: 'card' }, h('h2', null, 'Where the stock went'), splitBar(s.split)),
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, 'Stock counts this month'),
          h('a', { class: 'btn btn-ghost btn-sm', href: '/api/export/counts.csv', download: '' }, 'Export all counts')),
        monthCounts.length ? monthCounts.map((c) => h('div', { class: 'count-block' },
          h('p', null, h('b', null, fmtDate(c.date)), h('span', { class: 'muted' }, ` · ${c.byName || ''}${c.notes ? ` · ${c.notes}` : ''}`)),
          countResult(c))) : h('p', { class: 'muted' }, 'No counts this month.')));
  }

  // ---------------------------------------------------------------- settings (admin)

  async function viewSettings() {
    if (!isAdmin()) return h('p', null, 'Admins only.');
    const [cfg, users] = await Promise.all([api('GET', '/config'), api('GET', '/users')]);
    S.cfg = cfg;
    const st = cfg.settings;
    const num = (v) => h('input', { type: 'text', inputmode: 'numeric', class: 'field', value: String(v) });
    const low = Object.fromEntries(flavours().map((f) => [f.code, num(st.lowStock[f.code])]));
    const nearDays = num(st.nearExpiryDays);
    const largeOut = num(st.largeOutCans);
    const largeIn = num(st.largeInCans);
    const shelf = num(st.shelfLifeMonths);
    const editHours = num(st.staffEditHours);
    const largeMerch = num(st.largeMerchQty);
    const err = errorBox();
    const settingsForm = h('form', {
      class: 'card',
      onsubmit: async (ev) => {
        ev.preventDefault();
        showError(err, '');
        try {
          const r = await api('PUT', '/settings', {
            lowStock: Object.fromEntries(Object.entries(low).map(([k, el]) => [k, el.value])),
            nearExpiryDays: nearDays.value, largeOutCans: largeOut.value, largeInCans: largeIn.value,
            shelfLifeMonths: shelf.value, staffEditHours: editHours.value, largeMerchQty: largeMerch.value,
          });
          S.cfg.settings = r.settings;
          S.dirty = false;
          toast('Settings saved');
        } catch (e) { showError(err, e.message); }
      },
    },
    h('h2', null, 'Alerts and checks'), err,
    h('p', { class: 'label' }, 'Low-stock warning when a flavour drops below (cans)'),
    h('div', { class: 'three' }, flavours().map((f) => field(f.name, low[f.code]))),
    h('div', { class: 'two' },
      field('Warn about batches this many days before expiry', nearDays),
      field('Fill expiry automatically: shelf life in months (0 = off)', shelf),
      field('Ask before saving a shipment or return over (cans)', largeOut),
      field('Ask before saving a batch over (cans)', largeIn),
      field('Ask before saving a PR-item entry over (pieces)', largeMerch),
      field('Staff can edit their own entries for (hours)', editHours)),
    h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save settings'));

    const uErr = errorBox();
    const uName = h('input', { type: 'text', class: 'field', maxlength: '40' });
    const uRole = select([{ value: 'staff', label: 'Warehouse staff' }, { value: 'admin', label: 'Admin' }], 'staff');
    const uPin = h('input', { type: 'text', inputmode: 'numeric', class: 'field', maxlength: '8', autocomplete: 'off' });
    const update = async (u, body, msg) => {
      try { await api('PUT', `/users/${u.id}`, body); toast(msg); render(); } catch (e) { modal({ title: 'Could not update', body: h('p', null, e.message), cancel: null }); }
    };
    const usersCard = h('section', { class: 'card' },
      h('h2', null, 'People'),
      h('div', { class: 'user-list' }, users.map((u) => h('div', { class: `user-row${u.active ? '' : ' inactive'}` },
        h('div', null, h('b', null, u.name), h('span', { class: 'muted' }, ` · ${u.role === 'admin' ? 'Admin' : 'Staff'}${u.active ? '' : ' · deactivated'}`)),
        h('div', { class: 'user-actions' },
          h('button', {
            type: 'button', class: 'btn btn-ghost btn-sm',
            onclick: async () => {
              const pin = await modal({ title: `New PIN for ${u.name}`, body: h('p', null, '4 to 8 digits. They will be logged out on other devices.'), ok: 'Set PIN', input: { type: 'text', inputmode: 'numeric', maxlength: '8' } });
              if (pin) update(u, { pin }, 'PIN changed');
            },
          }, 'Reset PIN'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => update(u, { role: u.role === 'admin' ? 'staff' : 'admin' }, 'Role changed') }, u.role === 'admin' ? 'Make staff' : 'Make admin'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => update(u, { active: !u.active }, u.active ? 'Deactivated' : 'Reactivated') }, u.active ? 'Deactivate' : 'Reactivate'))))),
      h('form', {
        class: 'add-user',
        onsubmit: async (ev) => {
          ev.preventDefault();
          showError(uErr, '');
          try {
            await api('POST', '/users', { name: uName.value, role: uRole.value, pin: uPin.value });
            S.dirty = false;
            toast('Person added');
            render();
          } catch (e) { showError(uErr, e.message); }
        },
      }, h('h3', null, 'Add a person'), uErr,
      h('div', { class: 'three' }, field('Name', uName), field('Role', uRole), field('PIN (4–8 digits)', uPin)),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Add')));

    return h('div', { class: 'wide' }, pageHead('Settings'), settingsForm, usersCard,
      h('section', { class: 'card' },
        h('h2', null, 'Data'),
        h('p', { class: 'muted' }, 'The server keeps a copy of the data every day (last 30 days). You can also download a full copy.'),
        h('div', { class: 'link-row' },
          h('a', { class: 'btn btn-ghost', href: '/api/backup', download: '' }, 'Download full backup'),
          h('a', { class: 'btn btn-ghost', href: '#/audit' }, 'Change log'))));
  }

  async function viewAudit() {
    if (!isAdmin()) return h('p', null, 'Admins only.');
    const rows = await api('GET', '/audit');
    return h('div', { class: 'wide' },
      pageHead('Change log', '#/', 'Every add, edit and delete — who and when'),
      h('div', { class: 'card-head' }, h('span'), h('a', { class: 'btn btn-ghost btn-sm', href: '/api/export/audit.csv', download: '' }, 'Export to Excel (CSV)')),
      h('section', { class: 'card' }, h('ol', { class: 'log' }, rows.map((a) => h('li', { class: `act-${a.action}` },
        h('div', { class: 'muted small' }, `${fmtWhen(a.at)} · ${a.userName || '—'}`),
        a.entity === 'entry' && a.entityId ? h('a', { href: `#/entry/${a.entityId}` }, a.summary)
          : a.entity === 'merch_entry' && a.entityId ? h('a', { href: `#/pr-entry/${a.entityId}` }, a.summary)
            : h('div', null, a.summary))))),
      rows.length >= 500 ? h('p', { class: 'muted' }, 'Showing the latest 500. The export has everything.') : null);
  }

  // ---------------------------------------------------------------- PR items (UNcubes, tote bags, keychains…)

  const PR_TYPE = { in: 'Stock in', out: 'Sent out', return: 'Return' };
  const allPurposes = () => S.mcfg.purposeGroups.flatMap((g) => g.purposes);
  const purposeName = (code) => allPurposes().find((p) => p.code === code)?.name || code;
  const groupColour = (s) => S.mcfg.purposeGroups.find((g) => g.code === s.group)?.colour;
  const PR_PARTY_LABEL = {
    influencer: 'Influencer name', event: 'Event name', giveaway: 'Winner / contest name', corporate: 'Company name',
    partner: 'Distributor / store name', order_freebie: 'Order number (optional)', internal: 'Who took it? (optional)',
    transfer: 'Warehouse name', writeoff: 'Note (optional)', other: 'Party name',
  };

  function prHome(switcher, big, small) {
    const strip = h('div', { class: 'stock-strip' });
    api('GET', '/merch/dashboard').then((d) => {
      if (!d.items.length) {
        fill(strip, h('p', { class: 'note' }, 'No PR items yet. Tap “Items” below to add UNcubes, tote bags, keychains…'));
        return;
      }
      fill(strip,
        h('div', { class: 'pr-strip' }, d.items.filter((i) => i.active).map((i) => h('div', { class: `pr-chip${i.low ? ' low' : ''}` },
          h('span', null, i.name), h('b', null, fmt(i.stock))))),
        d.low.length ? h('p', { class: 'warn-line' }, '⚠ Low stock: ', d.low.map((i) => i.name).join(', ')) : null);
    }).catch(() => {});
    return h('div', { class: 'home' },
      switcher,
      h('div', { class: 'big-grid' },
        big('#/pr-in', 'b-in', 'in', 'Add stock', 'PR items received'),
        big('#/pr-out', 'b-out', 'out', 'Send out', 'Kits, events, partners'),
        big('#/pr-stock', 'b-view', 'stock', 'View stock', 'PR items in stock')),
      strip,
      h('div', { class: 'small-grid' },
        small('#/pr-items', 'list', 'Items'),
        small('#/pr-return', 'return', 'Add return'),
        small('#/pr-count', 'count', 'Count stock'),
        small('#/pr-history', 'list', 'History'),
        isAdmin() ? small('#/pr-reports', 'report', 'Monthly report') : null,
        isAdmin() ? small('#/audit', 'log', 'Change log') : null));
  }

  /** Asks for a new item's name (and how many are in stock now). Returns the item or null. */
  async function newItemDialog({ withQty }) {
    let name = ''; let qty = 0; let error = '';
    for (;;) {
      const nameIn = h('input', { class: 'field', type: 'text', maxlength: '60', value: name, placeholder: 'e.g. Tote bag', autocapitalize: 'words' });
      const q = withQty ? stepper({ value: qty, label: 'pieces in stock now', quick: [10, 50] }) : null;
      const ok = await modal({
        title: 'Add a new item',
        body: [
          error ? h('div', { class: 'form-error' }, error) : null,
          field('Item name', nameIn),
          q ? h('div', { class: 'fld' }, h('span', { class: 'fld-label' }, 'How many do you have right now?'), q.el,
            h('span', { class: 'fld-hint' }, 'Put 0 if none yet. You can add stock later.')) : null,
        ],
        ok: 'Add item',
        focus: nameIn,
      });
      if (!ok) return null;
      name = nameIn.value; qty = q ? q.get() : 0;
      if (!name.trim()) { error = 'Enter the item name'; continue; }
      try {
        const r = await api('POST', '/merch/items', { name, openingQty: qty });
        toast(`${r.item.name} added`);
        return r.item;
      } catch (e) { error = e.message; }
    }
  }

  /** Rows of [item ▾] [− qty +]. */
  function itemLinesEditor({ items, initial, allowNew, onChange }) {
    const catalogue = items.filter((i) => i.active || initial.some((l) => l.itemId === i.id));
    const rows = [];
    const list = h('div', { class: 'item-lines' });
    const options = () => [
      { value: '', label: 'Choose item…' },
      ...catalogue.map((i) => ({ value: String(i.id), label: `${i.name} · ${fmt(i.stock)} in stock` })),
      ...(allowNew ? [{ value: '__new', label: '＋ Add a new item…' }] : []),
    ];
    function refreshOptions() {
      for (const r of rows) {
        const v = r.sel.value;
        fill(r.sel, options().map((o) => h('option', { value: o.value }, o.label)));
        r.sel.value = v;
      }
    }
    function addRow(data) {
      const sel = select(options(), data.itemId ? String(data.itemId) : '', 'field big-select');
      const qty = stepper({ value: data.qty ?? 1, label: 'quantity', quick: [5, 10, 50], onChange: () => onChange() });
      let prev = sel.value;
      sel.addEventListener('change', async () => {
        if (sel.value === '__new') {
          const item = await newItemDialog({ withQty: false });
          if (item) { catalogue.push(item); refreshOptions(); sel.value = String(item.id); } else sel.value = prev;
        }
        prev = sel.value;
        S.dirty = true;
        onChange();
      });
      const row = {
        sel, qty,
        el: h('div', { class: 'item-line' }, sel,
          h('div', { class: 'item-line-qty' }, qty.el,
            h('button', {
              type: 'button', class: 'line-x', 'aria-label': 'Remove this item',
              onclick: () => { rows.splice(rows.indexOf(row), 1); row.el.remove(); S.dirty = true; onChange(); },
            }, 'Remove'))),
      };
      rows.push(row);
      list.append(row.el);
      onChange();
    }
    for (const l of (initial.length ? initial : [{}])) addRow(l);
    return {
      el: h('div', null, list, h('button', { type: 'button', class: 'add-btn add-wide', onclick: () => { addRow({}); S.dirty = true; } }, '+ Add another item')),
      get: () => rows.filter((r) => r.sel.value && r.sel.value !== '__new').map((r) => ({ itemId: Number(r.sel.value), qty: r.qty.get() })),
      unchosen: () => rows.some((r) => !r.sel.value || r.sel.value === '__new'),
      item: (id) => catalogue.find((i) => i.id === id),
    };
  }

  function purposeSelect(value) {
    return select([
      { value: '', label: 'Choose…' },
      ...S.mcfg.purposeGroups.map((g) => ({ group: g.name.toUpperCase(), options: g.purposes.map((p) => ({ value: p.code, label: p.name })) })),
    ], value, 'field big-select');
  }

  function prItemsLine(items) {
    return h('div', { class: 'items-line' }, items.map((x) => h('span', { class: 'pr-tag' }, `${x.name} `, h('b', null, fmt(x.qty)))));
  }

  async function viewPrForm(type, entry = null) {
    const today = localDay();
    const err = errorBox();
    const items = await api('GET', '/merch/items');
    if (entry && type === 'out') {
      // This entry's own pieces are already out of stock: add them back for the preview.
      for (const l of entry.items) { const it = items.find((i) => i.id === l.itemId); if (it) it.stock += l.qty; }
    }
    const date = dateInput(entry?.date || today, { max: today });
    const notes = notesBox(entry?.notes);
    const refNo = h('input', { type: 'text', class: 'field', value: entry?.refNo || '', maxlength: '80', autocapitalize: 'characters' });
    const totals = h('div', { class: 'ship-totals' });
    let lines = null;
    const drawTotals = () => {
      if (!lines) return;
      const chosen = lines.get();
      const t = chosen.reduce((a, x) => a + x.qty, 0);
      fill(totals,
        h('div', { class: 'tot-main' }, h('span', null, type === 'out' ? 'Total going out' : 'Total'), h('b', null, `${fmt(t)} pieces`)),
        type === 'out' && chosen.length ? h('div', { class: 'tot-rows' }, chosen.map((x) => {
          const it = lines.item(x.itemId);
          const left = (it?.stock ?? 0) - x.qty;
          return h('div', { class: `tot-row pr${left < 0 ? ' short' : ''}` }, h('span', null, it?.name), h('b', null, fmt(x.qty)),
            h('small', null, left < 0 ? `only ${fmt(it?.stock ?? 0)} in stock` : `${fmt(left)} left`));
        })) : null);
    };
    lines = itemLinesEditor({
      items, initial: entry ? entry.items.map((x) => ({ itemId: x.itemId, qty: x.qty })) : [], allowNew: type === 'in', onChange: drawTotals,
    });
    drawTotals();

    let top;
    let purpose = null; let party = null; let source = null; let reason = null;
    if (type === 'out') {
      purpose = purposeSelect(entry?.purpose || '');
      const label = h('span', { class: 'fld-label' }, 'Party name');
      party = partyPicker({ value: entry?.party || '', channel: () => purpose.value, source: '/merch/parties' });
      const sync = () => { label.textContent = PR_PARTY_LABEL[purpose.value] || 'Who is it going to?'; party.refresh(); };
      purpose.addEventListener('change', sync);
      sync();
      top = h('section', { class: 'card' }, h('h2', null, '1. What is it for?'), purpose, h('label', { class: 'fld' }, label, party.el));
    } else if (type === 'return') {
      party = partyPicker({ value: entry?.party || '', placeholder: 'Who sent the items back?', source: '/merch/parties' });
      reason = select([{ value: '', label: 'Choose…' }, ...S.mcfg.returnReasons.map((r) => ({ value: r, label: r }))], entry?.reason || '', 'field big-select');
      if (entry?.reason && !S.mcfg.returnReasons.includes(entry.reason)) reason.append(h('option', { value: entry.reason, selected: true }, entry.reason));
      top = h('section', { class: 'card' }, h('label', { class: 'fld' }, h('span', { class: 'fld-label' }, 'Returned by'), party.el), field('Reason', reason));
    } else {
      source = h('input', { type: 'text', class: 'field', value: entry?.source || '', maxlength: '120', placeholder: 'Supplier / printer (optional)' });
    }

    const saveBtn = h('button', { type: 'submit', class: 'btn btn-primary btn-block btn-save' },
      entry ? 'Save changes' : { in: 'Save stock', out: 'Save', return: 'Save return' }[type]);
    const form = h('form', {
      class: 'form',
      oninput: () => { S.dirty = true; },
      onsubmit: async (ev) => {
        ev.preventDefault();
        showError(err, '');
        if (type === 'out' && !purpose.value) return showError(err, 'Choose what the items are for');
        if (type === 'out' && !party.get() && !S.mcfg.partyOptional.includes(purpose.value)) return showError(err, `Enter the ${PR_PARTY_LABEL[purpose.value].toLowerCase()}`);
        if (type === 'return' && !party.get()) return showError(err, 'Enter who returned the items');
        if (type === 'return' && !reason.value) return showError(err, 'Choose a reason');
        if (lines.unchosen()) return showError(err, 'Choose the item on every line, or remove the empty line');
        const chosen = lines.get();
        if (!chosen.length) return showError(err, 'Add at least one item');
        if (chosen.some((x) => x.qty < 1)) return showError(err, 'Each item needs a number of 1 or more');
        const payload = {
          type, date: date.value, items: chosen, notes: notes.value, refNo: refNo.value,
          purpose: purpose?.value, party: party?.get(), source: source?.value, reason: reason?.value,
        };
        saveBtn.disabled = true;
        try {
          const r = await saveWithConfirm(entry ? 'PUT' : 'POST', entry ? `/merch/entries/${entry.id}` : '/merch/entries', payload);
          if (!r) return;
          const e = r.entry;
          const head = type === 'out' ? `${e.purposeName}${e.party ? ` · ${e.party}` : ''}` : type === 'return' ? `Back from ${e.party}` : (e.source || 'Stock added');
          savedScreen({
            title: entry ? 'Changes saved' : { in: 'Stock saved', out: 'Saved — sent out', return: 'Return saved' }[type],
            lines: [head, h('p', { class: 'big-num' }, `${fmt(e.total)} pieces`), prItemsLine(e.items),
              h('div', { class: 'stock-after' }, h('span', { class: 'muted' }, 'Stock now:'),
                e.items.map((x) => h('span', { class: 'pr-tag' }, `${x.name} `, h('b', null, fmt(r.stock[x.itemId] ?? 0)))))],
            actions: entry
              ? [{ label: 'Done', run: () => go(`#/pr-entry/${entry.id}`) }]
              : [{ label: 'Home', run: () => go('#/') }, { label: 'Add another', run: () => render() }],
          });
        } catch (ex) { showError(err, ex.message); } finally { saveBtn.disabled = false; }
      },
    },
    err,
    top,
    h('section', { class: 'card' },
      h('h2', null, type === 'out' ? '2. Which items?' : 'Items'),
      type === 'in' ? h('p', { class: 'muted small' }, 'Not in the list? Choose “＋ Add a new item…” at the bottom of the list.') : null,
      lines.el),
    h('section', { class: 'card' },
      field('Date', date),
      source ? field('Where from', source) : null,
      h('details', { class: 'more', open: Boolean(entry && (entry.refNo || entry.notes)) },
        h('summary', null, type === 'in' ? 'Invoice / PO no, note (optional)' : 'Reference no, note (optional)'),
        field(type === 'in' ? 'Invoice / PO number' : 'Reference number', refNo),
        field('Note', notes))),
    h('div', { class: `save-bar${type === 'out' ? ' sticky' : ''}` }, totals, saveBtn));

    const title = { in: 'Add PR stock', out: 'Send out PR items', return: 'PR items return' }[type];
    return h('div', null, pageHead(entry ? `Edit ${PR_TYPE[type].toLowerCase()} #${entry.id}` : title, entry ? `#/pr-entry/${entry.id}` : '#/'), form);
  }

  async function viewPrItems() {
    const items = await api('GET', '/merch/items');
    const update = async (it, body, msg) => {
      try { await api('PUT', `/merch/items/${it.id}`, body); toast(msg); render(); } catch (e) { modal({ title: 'Could not update', body: h('p', null, e.message), cancel: null }); }
    };
    const addBtn = h('button', {
      type: 'button', class: 'btn btn-primary btn-block btn-save',
      onclick: async () => { const it = await newItemDialog({ withQty: true }); if (it) render(); },
    }, '+ Add a new item');
    return h('div', null,
      pageHead('PR items', '#/', 'Everything we give away or send out besides cans'),
      addBtn,
      h('section', { class: 'card', style: { 'margin-top': '.9rem' } },
        items.length ? h('div', { class: 'user-list' }, items.map((it) => h('div', { class: `user-row${it.active ? '' : ' inactive'}` },
          h('div', null,
            h('b', null, it.name),
            h('div', { class: 'muted small' }, `${fmt(it.stock)} in stock`, it.lowStock ? ` · low below ${fmt(it.lowStock)}` : '', it.active ? '' : ' · switched off'),
            it.low ? h('span', { class: 'badge st-crit' }, '⚠ Low') : null),
          isAdmin() ? h('div', { class: 'user-actions' },
            h('button', {
              type: 'button', class: 'btn btn-ghost btn-sm',
              onclick: async () => {
                const v = await modal({ title: `Rename ${it.name}`, body: null, ok: 'Rename', input: { type: 'text', value: it.name, maxlength: '60' } });
                if (v !== null && v.trim() && v.trim() !== it.name) update(it, { name: v }, 'Renamed');
              },
            }, 'Rename'),
            h('button', {
              type: 'button', class: 'btn btn-ghost btn-sm',
              onclick: async () => {
                const v = await modal({ title: `Low-stock level for ${it.name}`, body: h('p', null, 'Warn when stock drops below this number. 0 = no warning.'), ok: 'Save', input: { type: 'text', inputmode: 'numeric', value: String(it.lowStock) } });
                if (v !== null) update(it, { lowStock: v }, 'Saved');
              },
            }, 'Low-stock level'),
            h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => update(it, { active: !it.active }, it.active ? 'Switched off' : 'Switched on') },
              it.active ? 'Switch off' : 'Switch on')) : null)))
          : h('p', { class: 'muted' }, 'No items yet. Add UNcubes, tote bags, keychains… with the button above.'),
        !isAdmin() && items.length ? h('p', { class: 'muted small' }, 'To rename an item or remove one from the list, ask the admin.') : null));
  }

  function prOutPanel(o) {
    const free = o.split.find((x) => x.group === 'pr');
    return h('div', null,
      h('div', { class: 'out-head' }, h('span', { class: 'big-num' }, fmt(o.total)), h('span', { class: 'muted' }, ' pieces out')),
      o.total ? h('h3', null, 'What it was for') : null,
      splitBar(o.split, groupColour, 'pieces'),
      free?.total ? h('p', { class: 'note' }, `PR & marketing: ${fmt(free.total)} pieces (${free.pct}% of everything that went out).`) : null,
      o.byItem.length ? h('div', { class: 'two-tables' },
        h('div', null, h('h3', null, 'By item'), h('table', { class: 'tbl' },
          h('tbody', null, o.byItem.map((r) => h('tr', null, h('td', null, r.name), h('td', { class: 'num' }, h('b', null, fmt(r.qty)))))))),
        h('div', null, h('h3', null, 'By purpose'), h('table', { class: 'tbl' },
          h('tbody', null, o.byPurpose.map((r) => h('tr', null, h('td', null, r.name), h('td', { class: 'num' }, h('b', null, fmt(r.total))))))))) : null);
  }

  function prCountResult(c) {
    return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl count-tbl' },
      h('thead', null, h('tr', null, h('th', null, 'Item'), h('th', { class: 'num' }, 'Counted'), h('th', { class: 'num' }, 'In app'), h('th', { class: 'num' }, 'Result'))),
      h('tbody', null, c.lines.map((l) => h('tr', null,
        h('td', null, l.name),
        h('td', { class: 'num' }, fmt(l.counted)),
        h('td', { class: 'num' }, fmt(l.calculated)),
        h('td', { class: `num diff ${l.diff === 0 ? 'ok' : 'bad'}` }, l.diff === 0 ? '✓ Matches' : l.diff < 0 ? `${fmt(-l.diff)} missing` : `${fmt(l.diff)} extra`))))));
  }

  async function viewPrStock() {
    const d = await api('GET', '/merch/dashboard');
    if (!d.items.length) {
      return h('div', null, pageHead('PR items stock'),
        h('p', null, 'No PR items yet.'), h('a', { href: '#/pr-items', class: 'btn btn-primary' }, 'Add items'));
    }
    let period = 'today';
    const outBox = h('div');
    const segBtns = {};
    const drawOut = () => {
      for (const [k, b] of Object.entries(segBtns)) b.setAttribute('aria-pressed', String(k === period));
      fill(outBox, prOutPanel(period === 'today' ? d.todayOut : d.monthOut));
    };
    segBtns.today = h('button', { type: 'button', class: 'seg', onclick: () => { period = 'today'; drawOut(); } }, 'Today');
    segBtns.month = h('button', { type: 'button', class: 'seg', onclick: () => { period = 'month'; drawOut(); } }, 'This month');
    drawOut();
    const lc = d.lastCount;
    return h('div', { class: 'wide' },
      pageHead('PR items stock'),
      h('div', { class: 'stock-cards pr-cards' }, d.items.map((i) => h('div', { class: `stock-card${i.low ? ' low' : ''}${i.active ? '' : ' inactive'}` },
        h('div', { class: 'sc-name' }, i.name),
        h('div', { class: 'sc-num' }, fmt(i.stock)),
        h('div', { class: 'sc-sub' }, i.active ? 'pieces' : 'pieces · switched off'),
        i.low ? h('div', { class: 'sc-low' }, `⚠ Low — below ${fmt(i.lowStock)}`) : null))),
      d.low.length ? h('div', { class: 'alerts' }, d.low.map((i) => h('div', { class: 'alert alert-crit' }, `⚠ ${i.name} is low: ${fmt(i.stock)} left (alert below ${fmt(i.lowStock)})`))) : null,
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, 'Out'), h('div', { class: 'segs' }, segBtns.today, segBtns.month)),
        outBox),
      lc ? h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', null, `Last count · ${fmtDate(lc.date)}`), h('a', { href: '#/pr-count', class: 'btn btn-ghost btn-sm' }, 'Count now')),
        h('p', { class: 'muted small' }, `By ${lc.byName || '—'} · ${lc.mismatches ? `${lc.mismatches} item(s) different` : 'everything matched'}`),
        prCountResult(lc)) : null,
      h('div', { class: 'link-row' },
        h('a', { href: '#/pr-history', class: 'btn btn-ghost' }, 'History'),
        h('a', { href: '#/pr-items', class: 'btn btn-ghost' }, 'Items'),
        h('a', { href: '#/pr-reports', class: 'btn btn-ghost' }, 'Monthly report'),
        h('a', { href: '/api/merch/export/stock.csv', class: 'btn btn-ghost', download: '' }, 'Export stock')));
  }

  async function viewPrCount() {
    const today = localDay();
    const err = errorBox();
    const items = (await api('GET', '/merch/items')).filter((i) => i.active);
    if (!items.length) return h('div', null, pageHead('Count PR items'), h('p', null, 'No PR items yet.'));
    const date = dateInput(today, { max: today });
    const steppers = new Map();
    const rows = items.map((it) => {
      const st = stepper({ value: 0, label: `${it.name} count`, quick: [10, 50] });
      steppers.set(it.id, st);
      return h('div', { class: 'frow' }, h('div', { class: 'frow-name' }, it.name), st.el);
    });
    const notes = notesBox('');
    const saveBtn = h('button', { type: 'submit', class: 'btn btn-primary btn-block btn-save' }, 'Check my count');
    const form = h('form', {
      class: 'form',
      oninput: () => { S.dirty = true; },
      onsubmit: async (ev) => {
        ev.preventDefault();
        showError(err, '');
        saveBtn.disabled = true;
        try {
          const counted = Object.fromEntries([...steppers].map(([id, st]) => [id, st.get()]));
          const r = await api('POST', '/merch/counts', { date: date.value, counted, notes: notes.value });
          savedScreen({
            title: r.count.mismatches ? 'Count saved' : 'Count saved — all matches',
            lines: [prCountResult(r.count), r.count.mismatches ? h('p', { class: 'muted' }, 'The admin can see this difference. Re-count if you think you made a mistake.') : null],
            actions: [{ label: 'Home', run: () => go('#/') }, { label: 'Count again', run: () => render() }],
          });
        } catch (e) { showError(err, e.message); } finally { saveBtn.disabled = false; }
      },
    },
    err,
    h('section', { class: 'card' }, h('p', null, 'Count each PR item in the warehouse and enter the number.'), field('Date of count', date)),
    h('section', { class: 'card' }, h('h2', null, 'Pieces counted'), h('div', { class: 'fcounts' }, rows)),
    h('details', { class: 'card more' }, h('summary', null, 'Add a note'), notes),
    h('div', { class: 'save-bar' }, saveBtn));
    return h('div', null, pageHead('Count PR items', '#/'), form);
  }

  function prTitle(e) {
    if (e.type === 'in') return `Stock in${e.source ? ` · ${e.source}` : ''}`;
    if (e.type === 'return') return `Return · ${e.party}`;
    return `${e.purposeName}${e.party ? ` · ${e.party}` : ''}`;
  }

  function prEntryCard(e) {
    return h('a', { href: `#/pr-entry/${e.id}`, class: `entry-card t-${e.type}${e.deletedAt ? ' deleted' : ''}` },
      h('div', { class: 'ec-top' },
        h('span', { class: `type-pill t-${e.type}` }, PR_TYPE[e.type]),
        h('span', { class: 'muted small' }, fmtDate(e.date)),
        e.updatedAt ? h('span', { class: 'badge st-none' }, 'edited') : null,
        e.deletedAt ? h('span', { class: 'badge st-crit' }, 'deleted') : null),
      h('div', { class: 'ec-title' }, prTitle(e)),
      h('div', { class: 'ec-bottom' }, prItemsLine(e.items), h('b', { class: 'ec-total' }, `${e.type === 'out' ? '−' : '+'}${fmt(e.total)}`)),
      h('div', { class: 'muted small' }, `by ${e.createdByName || '—'}${e.refNo ? ` · ${e.refNo}` : ''}`));
  }

  async function viewPrHistory() {
    const today = localDay();
    S.prHist ??= { from: addDays(today, -30), to: today, type: '', item: '', purpose: '', party: '', deleted: false };
    const f = S.prHist;
    const items = await api('GET', '/merch/items');
    const from = dateInput(f.from); const to = dateInput(f.to);
    from.required = false; to.required = false;
    const type = select([{ value: '', label: 'All entries' }, { value: 'out', label: 'Sent out' }, { value: 'in', label: 'Stock in' }, { value: 'return', label: 'Returns' }], f.type);
    const item = select([{ value: '', label: 'All items' }, ...items.map((i) => ({ value: String(i.id), label: i.name }))], f.item);
    const purpose = select([
      { value: '', label: 'Any purpose' },
      ...S.mcfg.purposeGroups.map((g) => ({ group: g.name.toUpperCase(), options: [{ value: `grp:${g.code}`, label: `All ${g.name}` }, ...g.purposes.map((p) => ({ value: p.code, label: p.name }))] })),
    ], f.purpose);
    const party = h('input', { type: 'search', class: 'field', value: f.party, placeholder: 'Any party', list: 'pr-party-list' });
    const partyList = h('datalist', { id: 'pr-party-list' });
    api('GET', '/merch/parties').then((ps) => fill(partyList, ps.map((p) => h('option', { value: p.name })))).catch(() => {});
    const delBox = isAdmin() ? h('input', { type: 'checkbox', checked: f.deleted }) : null;
    const out = h('div');
    const exportBtn = h('a', { class: 'btn btn-ghost btn-sm', download: '' }, 'Export to Excel (CSV)');
    let seq = 0;
    async function load() {
      Object.assign(f, { from: from.value, to: to.value, type: type.value, item: item.value, purpose: purpose.value, party: party.value.trim(), deleted: delBox ? delBox.checked : false });
      const p = { from: f.from, to: f.to, type: f.type, item: f.item, party: f.party, deleted: f.deleted };
      if (f.purpose.startsWith('grp:')) p.group = f.purpose.slice(4); else p.purpose = f.purpose;
      const q = historyQuery(p);
      exportBtn.href = `/api/merch/export/entries.csv?${q}`;
      const mine = ++seq;
      fill(out, h('p', { class: 'loading' }, 'Loading…'));
      try {
        const r = await api('GET', `/merch/entries?${q}`);
        if (mine !== seq) return;
        const tot = { in: 0, out: 0, return: 0 };
        for (const e of r.entries) tot[e.type] += e.total;
        fill(out,
          h('p', { class: 'hist-sum' }, `${fmt(r.entries.length)} entries · out ${fmt(tot.out)} pieces · in ${fmt(tot.in)} · returns ${fmt(tot.return)}`),
          r.truncated ? h('p', { class: 'note' }, 'Showing the latest 500. Narrow the dates to see older ones — the export has everything.') : null,
          r.entries.length ? h('div', { class: 'entry-list' }, r.entries.map(prEntryCard)) : h('p', { class: 'muted' }, 'Nothing matches these filters.'));
      } catch (e) { if (mine === seq) fill(out, h('div', { class: 'form-error' }, e.message)); }
    }
    let timer;
    const filters = h('details', { class: 'card filters', open: window.matchMedia('(min-width: 720px)').matches },
      h('summary', null, 'Filters'),
      h('div', { class: 'filter-grid' },
        field('From', from), field('To', to), field('Type', type), field('Item', item), field('Purpose', purpose),
        field('Party', party), partyList,
        delBox ? h('label', { class: 'check' }, delBox, ' Show deleted entries') : null),
      h('div', { class: 'quick-dates' },
        h('button', { type: 'button', class: 'chip', onclick: () => { from.value = today; to.value = today; load(); } }, 'Today'),
        h('button', { type: 'button', class: 'chip', onclick: () => { from.value = `${today.slice(0, 7)}-01`; to.value = today; load(); } }, 'This month'),
        h('button', { type: 'button', class: 'chip', onclick: () => { from.value = addDays(today, -30); to.value = today; load(); } }, 'Last 30 days'),
        h('button', { type: 'button', class: 'chip', onclick: () => { from.value = ''; to.value = ''; load(); } }, 'All time')));
    filters.addEventListener('change', load);
    party.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 350); });
    load();
    return h('div', { class: 'wide' }, pageHead('PR items history'), filters, h('div', { class: 'card-head' }, h('span'), exportBtn), out);
  }

  async function viewPrEntry(id) {
    const { entry: e, history } = await api('GET', `/merch/entries/${encodeURIComponent(id)}`);
    const row = (k, v) => (v ? [h('dt', null, k), h('dd', null, v)] : null);
    const actions = e.canEdit ? h('div', { class: 'link-row' },
      h('a', { href: `#/pr-edit/${e.id}`, class: 'btn btn-primary' }, 'Edit'),
      h('button', {
        type: 'button', class: 'btn btn-danger-ghost',
        onclick: async () => {
          const ok = await modal({ title: 'Delete this entry?', body: h('p', null, `${PR_TYPE[e.type]}: ${prTitle(e)}, ${fmt(e.total)} pieces. The stock will change. A record of the deletion is kept.`), ok: 'Delete', danger: true });
          if (!ok) return;
          try {
            const r = await saveWithConfirm('POST', `/merch/entries/${e.id}/delete`, {});
            if (!r) return;
            toast('Deleted');
            go('#/pr-history');
          } catch (ex) { modal({ title: 'Could not delete', body: h('p', null, ex.message), cancel: null }); }
        },
      }, 'Delete')) : null;
    return h('div', null,
      pageHead(`PR ${PR_TYPE[e.type].toLowerCase()} #${e.id}`, '#/pr-history'),
      e.deletedAt ? h('div', { class: 'alert alert-crit' }, `Deleted by ${e.deletedByName} on ${fmtWhen(e.deletedAt)}`) : null,
      h('section', { class: 'card' },
        h('div', { class: 'ec-title big' }, prTitle(e)),
        h('div', { class: 'big-num' }, `${e.type === 'out' ? '−' : '+'}${fmt(e.total)} pieces`),
        h('table', { class: 'tbl' }, h('tbody', null, e.items.map((x) => h('tr', null, h('td', null, x.name), h('td', { class: 'num' }, h('b', null, fmt(x.qty))))))),
        h('dl', { class: 'dl' },
          row('Date', fmtDate(e.date)),
          row('Purpose', e.purposeName),
          row('Party', e.party),
          row('Where from', e.source),
          row('Reason', e.reason),
          row('Ref / invoice no', e.refNo),
          row('Notes', e.notes),
          row('Entered by', `${e.createdByName} · ${fmtWhen(e.createdAt)}`),
          row('Last edited', e.updatedAt ? `${e.updatedByName} · ${fmtWhen(e.updatedAt)}` : null))),
      actions,
      !e.canEdit && !e.deletedAt ? h('p', { class: 'muted small' }, 'Need to change this? Ask the admin.') : null,
      h('section', { class: 'card' }, h('h2', null, 'Change record'),
        h('ol', { class: 'log' }, history.map((x) => h('li', null,
          h('div', { class: 'muted small' }, `${fmtWhen(x.at)} · ${x.userName || '—'}`), h('div', null, x.summary))))));
  }

  async function viewPrEdit(id) {
    const { entry } = await api('GET', `/merch/entries/${encodeURIComponent(id)}`);
    if (!entry.canEdit) return h('div', null, pageHead('Edit', `#/pr-entry/${id}`), h('p', null, 'You can’t change this entry. Ask the admin.'));
    return viewPrForm(entry.type, entry);
  }

  async function viewPrReports(arg) {
    const now = localDay().slice(0, 7);
    const month = /^\d{4}-\d{2}$/.test(arg || '') ? arg : now;
    const months = [];
    for (let i = 0; i < 36; i += 1) {
      const d = new Date(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 - i, 1);
      months.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
    }
    const pick = select(months.map((m) => ({ value: m, label: fmtMonth(m) })), month, 'field big-select');
    pick.addEventListener('change', () => go(`#/pr-reports/${pick.value}`));
    const s = await api('GET', `/merch/summary?month=${month}`);
    const num = (n, sign = '') => (n ? `${sign}${fmt(n)}` : '–');
    const sumOf = (k) => s.items.reduce((t, r) => t + r[k], 0);
    return h('div', { class: 'wide' },
      pageHead('PR items · monthly summary', '#/pr-stock'),
      h('div', { class: 'card-head' }, pick,
        h('a', { class: 'btn btn-ghost btn-sm', href: `/api/merch/export/summary.csv?month=${month}`, download: '' }, 'Export to Excel (CSV)')),
      h('section', { class: 'card' },
        s.items.length ? h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
          h('thead', null, h('tr', null, h('th', null, 'Item'), h('th', { class: 'num' }, 'Opening'), h('th', { class: 'num' }, 'In'),
            h('th', { class: 'num' }, 'Returns'), h('th', { class: 'num' }, 'Out'), h('th', { class: 'num' }, 'Closing'))),
          h('tbody', null,
            s.items.map((r) => h('tr', null, h('td', null, r.name), h('td', { class: 'num' }, fmt(r.opening)), h('td', { class: 'num' }, num(r.in, '+')),
              h('td', { class: 'num' }, num(r.returns, '+')), h('td', { class: 'num' }, num(r.out, '−')), h('td', { class: 'num' }, h('b', null, fmt(r.closing))))),
            h('tr', { class: 'total-row' }, h('td', null, h('b', null, 'All items')), h('td', { class: 'num' }, fmt(sumOf('opening'))),
              h('td', { class: 'num' }, num(sumOf('in'), '+')), h('td', { class: 'num' }, num(sumOf('returns'), '+')),
              h('td', { class: 'num' }, num(sumOf('out'), '−')), h('td', { class: 'num' }, h('b', null, fmt(sumOf('closing')))))))) : h('p', { class: 'muted' }, 'Nothing this month.')),
      h('section', { class: 'card' }, h('h2', null, 'Where it went'), prOutPanel(s.out)));
  }

  // ---------------------------------------------------------------- routing

  const ROUTES = {
    '': viewHome, batch: () => viewBatch(), ship: () => viewShip(), return: () => viewReturn(), count: viewCount,
    stock: viewStock, history: viewHistory, entry: viewEntry, edit: viewEdit, reports: viewReports,
    settings: viewSettings, audit: viewAudit,
    'pr-in': () => viewPrForm('in'), 'pr-out': () => viewPrForm('out'), 'pr-return': () => viewPrForm('return'),
    'pr-stock': viewPrStock, 'pr-history': viewPrHistory, 'pr-entry': viewPrEntry, 'pr-edit': viewPrEdit,
    'pr-count': viewPrCount, 'pr-items': viewPrItems, 'pr-reports': viewPrReports,
  };

  function go(hash) {
    S.dirty = false;
    if (location.hash === hash) render(); else location.hash = hash;
  }

  let renderSeq = 0;
  async function render() {
    const mine = ++renderSeq;
    $overlay.querySelectorAll('.backdrop').forEach((b) => b.remove());
    if (!S.me) {
      document.getElementById('topbar').hidden = true;
      try {
        const node = await viewLogin();
        if (mine === renderSeq) fill($app, node);
      } catch (e) {
        fill($app, h('div', { class: 'form-error' }, e.message));
      }
      return;
    }
    const [name = '', arg] = location.hash.replace(/^#\/?/, '').split('/');
    const view = ROUTES[name] || viewHome;
    S.dirty = false;
    fill($app, h('p', { class: 'loading' }, 'Loading…'));
    try {
      const node = await view(arg);
      if (mine !== renderSeq) return;
      fill($app, node);
      window.scrollTo(0, 0);
    } catch (e) {
      if (mine !== renderSeq || e.status === 401) return;
      fill($app, h('div', null, pageHead('Problem'), h('div', { class: 'form-error' }, e.message),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: () => render() }, 'Try again')));
    }
  }

  let ignoreHash = false;
  window.addEventListener('hashchange', () => {
    if (ignoreHash) { ignoreHash = false; return; }
    if (S.dirty && !window.confirm('Leave without saving? What you entered will be lost.')) {
      ignoreHash = true;
      location.hash = S.hash;
      return;
    }
    S.hash = location.hash;
    render();
  });
  window.addEventListener('beforeunload', (ev) => { if (S.dirty) { ev.preventDefault(); ev.returnValue = ''; } });

  async function boot() {
    try {
      if (!S.me) S.me = (await api('GET', '/me')).user;
    } catch { S.me = null; }
    if (S.me) {
      [S.cfg, S.mcfg] = await Promise.all([api('GET', '/config'), api('GET', '/merch/config')]);
      document.getElementById('topbar').hidden = false;
      document.getElementById('who').textContent = S.me.name;
    }
    S.hash = location.hash;
    render();
  }

  document.getElementById('logout').addEventListener('click', async () => {
    if (S.dirty && !window.confirm('Leave without saving?')) return;
    try { await api('POST', '/logout', {}); } catch { /* ignore */ }
    S.me = null; S.dirty = false; S.hist = null;
    location.hash = '#/';
    render();
  });

  boot();
})();
