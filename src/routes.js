'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');

const {
  FLAVOURS, FLAVOUR_CODES, CATEGORIES, CHANNELS, PACK_SIZES, COURIERS, RETURN_REASONS,
  PARTY_OPTIONAL, DEFAULT_SETTINGS,
} = require('./config');
const { tx, getSettings, saveSetting } = require('./db');
const auth = require('./auth');
const {
  HttpError, bad, today, isDate, monthRange, toInt, cleanText, sumItems, zeroItems,
} = require('./util');
const stock = require('./stock');
const { sendCsv } = require('./csv');
const { mountMerch } = require('./merch');

const TYPE_LABEL = { in: 'Batch', out: 'Shipment', return: 'Return' };
const SIGN = { in: 1, out: -1, return: 1 };

function buildApi(db) {
  const api = express.Router();
  api.use(express.json({ limit: '200kb' }));
  api.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  // Every change must be JSON. Browsers can't send that cross-site without a CORS
  // preflight, which (with the SameSite cookie) stops cross-site request forgery.
  api.use((req, _res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) && !req.is('application/json')) {
      return next(new HttpError(415, 'Send JSON'));
    }
    next();
  });

  const nowIso = () => new Date().toISOString();

  function audit(user, action, entity, entityId, summary, before, after) {
    db.prepare(`INSERT INTO audit (at, user_id, user_name, action, entity, entity_id, summary, before_json, after_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      nowIso(), user?.id ?? null, user?.name ?? null, action, entity, entityId ?? null, summary,
      before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null,
    );
  }

  // ---------------- login ----------------

  const userCount = () => Number(db.prepare('SELECT COUNT(*) AS n FROM users').get().n);

  api.get('/setup-status', (_req, res) => res.json({ needsSetup: userCount() === 0 }));

  api.post('/setup', (req, res) => {
    const name = cleanText(req.body?.name, 40, 'Name');
    const pin = String(req.body?.pin ?? '');
    if (!name) throw bad('Enter your name');
    if (!auth.validPin(pin)) throw bad('PIN must be 4 to 8 digits');
    const user = tx(db, () => {
      if (userCount() > 0) throw new HttpError(409, 'The app is already set up');
      const r = db.prepare('INSERT INTO users (name, role, pin_hash, created_at) VALUES (?, ?, ?, ?)')
        .run(name, 'admin', auth.hashPin(pin), nowIso());
      const u = { id: Number(r.lastInsertRowid), name, role: 'admin' };
      audit(u, 'create', 'user', u.id, `Set up the app with admin ${name}`);
      return u;
    });
    auth.createSession(db, res, req, user.id);
    res.json({ user });
  });

  api.get('/login-users', (_req, res) => {
    res.json(db.prepare('SELECT id, name FROM users WHERE active = 1 ORDER BY name').all());
  });

  api.post('/login', (req, res) => {
    const id = toInt(req.body?.userId);
    const pin = String(req.body?.pin ?? '');
    const u = id ? db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(id) : null;
    if (!u) throw new HttpError(401, 'Choose your name');
    auth.checkLock(u.id);
    if (!auth.verifyPin(pin, u.pin_hash)) {
      auth.recordFailure(u.id);
      throw new HttpError(401, 'Wrong PIN');
    }
    auth.clearFailures(u.id);
    auth.createSession(db, res, req, u.id);
    res.json({ user: { id: u.id, name: u.name, role: u.role } });
  });

  api.post('/logout', (req, res) => {
    auth.endSession(db, req, res);
    res.json({ ok: true });
  });

  // Everything below needs a logged-in user.
  api.use(auth.requireUser(db));
  const admin = auth.requireAdmin;

  api.get('/me', (req, res) => res.json({ user: req.user }));

  api.get('/config', (_req, res) => {
    res.json({
      flavours: FLAVOURS, categories: CATEGORIES, packSizes: PACK_SIZES, couriers: COURIERS,
      returnReasons: RETURN_REASONS, partyOptional: [...PARTY_OPTIONAL], settings: getSettings(db),
      today: today(),
    });
  });

  // ---------------- settings & users (admin) ----------------

  api.put('/settings', admin, (req, res) => {
    const b = req.body || {};
    const before = getSettings(db);
    const next = structuredClone(before);
    const wholeNumber = (v, label, min, max) => {
      const n = toInt(v);
      if (n === null || n < min || n > max) throw bad(`${label} must be a whole number from ${min} to ${max}`);
      return n;
    };
    if (b.lowStock) {
      for (const f of FLAVOURS) {
        if (b.lowStock[f.code] !== undefined) next.lowStock[f.code] = wholeNumber(b.lowStock[f.code], `Low-stock level for ${f.name}`, 0, 10_000_000);
      }
    }
    if (b.nearExpiryDays !== undefined) next.nearExpiryDays = wholeNumber(b.nearExpiryDays, 'Near-expiry days', 1, 3650);
    if (b.largeOutCans !== undefined) next.largeOutCans = wholeNumber(b.largeOutCans, 'Large shipment size', 1, 10_000_000);
    if (b.largeInCans !== undefined) next.largeInCans = wholeNumber(b.largeInCans, 'Large batch size', 1, 10_000_000);
    if (b.shelfLifeMonths !== undefined) next.shelfLifeMonths = wholeNumber(b.shelfLifeMonths, 'Shelf life', 0, 120);
    if (b.largeMerchQty !== undefined) next.largeMerchQty = wholeNumber(b.largeMerchQty, 'Large PR-item entry size', 1, 10_000_000);
    if (b.staffEditHours !== undefined) next.staffEditHours = wholeNumber(b.staffEditHours, 'Staff edit window', 0, 24 * 365);
    tx(db, () => {
      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        if (JSON.stringify(before[key]) !== JSON.stringify(next[key])) saveSetting(db, key, next[key]);
      }
      audit(req.user, 'update', 'settings', null, 'Changed settings', before, next);
    });
    res.json({ settings: next });
  });

  api.get('/users', admin, (_req, res) => {
    res.json(db.prepare('SELECT id, name, role, active, created_at AS createdAt FROM users ORDER BY active DESC, name').all());
  });

  api.post('/users', admin, (req, res) => {
    const name = cleanText(req.body?.name, 40, 'Name');
    const role = req.body?.role === 'admin' ? 'admin' : 'staff';
    const pin = String(req.body?.pin ?? '');
    if (!name) throw bad('Enter a name');
    if (!auth.validPin(pin)) throw bad('PIN must be 4 to 8 digits');
    if (db.prepare('SELECT 1 FROM users WHERE name = ?').get(name)) throw bad('Someone already has that name');
    const id = tx(db, () => {
      const r = db.prepare('INSERT INTO users (name, role, pin_hash, created_at) VALUES (?, ?, ?, ?)')
        .run(name, role, auth.hashPin(pin), nowIso());
      const newId = Number(r.lastInsertRowid);
      audit(req.user, 'create', 'user', newId, `Added ${role} ${name}`);
      return newId;
    });
    res.json({ id });
  });

  api.put('/users/:id', admin, (req, res) => {
    const id = toInt(req.params.id);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) throw new HttpError(404, 'User not found');
    const b = req.body || {};
    const changes = [];
    const next = { name: u.name, role: u.role, active: u.active, pin_hash: u.pin_hash };
    if (b.name !== undefined) {
      const name = cleanText(b.name, 40, 'Name');
      if (!name) throw bad('Enter a name');
      if (name.toLowerCase() !== u.name.toLowerCase() && db.prepare('SELECT 1 FROM users WHERE name = ?').get(name)) {
        throw bad('Someone already has that name');
      }
      if (name !== u.name) { changes.push(`renamed ${u.name} to ${name}`); next.name = name; }
    }
    if (b.role !== undefined && ['admin', 'staff'].includes(b.role) && b.role !== u.role) {
      changes.push(`role ${u.role} → ${b.role}`); next.role = b.role;
    }
    if (b.active !== undefined && Boolean(b.active) !== Boolean(u.active)) {
      changes.push(b.active ? 'reactivated' : 'deactivated'); next.active = b.active ? 1 : 0;
    }
    if (b.pin !== undefined) {
      if (!auth.validPin(String(b.pin))) throw bad('PIN must be 4 to 8 digits');
      changes.push('PIN reset'); next.pin_hash = auth.hashPin(String(b.pin));
    }
    if (!changes.length) return res.json({ ok: true });
    const admins = Number(db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").get().n);
    if (u.role === 'admin' && u.active && (next.role !== 'admin' || !next.active) && admins <= 1) {
      throw bad('Keep at least one active admin');
    }
    tx(db, () => {
      db.prepare('UPDATE users SET name = ?, role = ?, active = ?, pin_hash = ? WHERE id = ?')
        .run(next.name, next.role, next.active, next.pin_hash, id);
      if (!next.active || next.pin_hash !== u.pin_hash || next.role !== u.role) {
        // Log them out everywhere (except the admin's own session when changing themselves).
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND user_id <> ?').run(id, req.user.id);
      }
      audit(req.user, 'update', 'user', id, `User ${u.name}: ${changes.join(', ')}`);
    });
    res.json({ ok: true });
  });

  // ---------------- stock views ----------------

  api.get('/dashboard', (_req, res) => {
    const settings = getSettings(db);
    const day = today();
    const levels = stock.stockLevels(db);
    const lowStock = FLAVOURS
      .filter((f) => levels[f.code] < (settings.lowStock[f.code] ?? 0))
      .map((f) => ({ flavour: f.code, stock: levels[f.code], threshold: settings.lowStock[f.code] }));
    const batches = stock.batchView(db, settings, day);
    res.json({
      today: day,
      stock: levels,
      total: sumItems(levels),
      lowStock,
      todayOut: stock.outSummary(db, day, day),
      monthOut: stock.outSummary(db, `${day.slice(0, 7)}-01`, day),
      expiring: batches.filter((b) => b.status === 'near' || b.status === 'expired'),
      lastCount: latestCounts(1)[0] || null,
    });
  });

  api.get('/batches', (_req, res) => {
    const settings = getSettings(db);
    res.json({ batches: stock.batchView(db, settings), nearExpiryDays: settings.nearExpiryDays });
  });

  api.get('/summary', (req, res) => {
    const range = monthRange(req.query.month);
    if (!range) throw bad('Choose a month');
    res.json(stock.monthlySummary(db, range));
  });

  api.get('/parties', (_req, res) => {
    const rows = db.prepare(`
      SELECT party AS name, MAX(date) AS last, COUNT(*) AS uses, GROUP_CONCAT(DISTINCT channel) AS channels
      FROM entries WHERE deleted_at IS NULL AND party IS NOT NULL
      GROUP BY party COLLATE NOCASE ORDER BY last DESC, uses DESC LIMIT 1000`).all();
    res.json(rows.map((r) => ({ name: r.name, last: r.last, uses: Number(r.uses), channels: r.channels ? r.channels.split(',') : [] })));
  });

  // ---------------- entries ----------------

  function filtersFrom(q, user) {
    const f = {};
    if (q.from) { if (!isDate(q.from)) throw bad('Bad start date'); f.from = q.from; }
    if (q.to) { if (!isDate(q.to)) throw bad('Bad end date'); f.to = q.to; }
    if (q.type) { if (!TYPE_LABEL[q.type]) throw bad('Bad entry type'); f.type = q.type; }
    if (q.flavour) { if (!FLAVOUR_CODES.includes(q.flavour)) throw bad('Bad flavour'); f.flavour = q.flavour; }
    if (q.category) { if (!CATEGORIES.some((c) => c.code === q.category)) throw bad('Bad category'); f.category = q.category; }
    if (q.channel) { if (!CHANNELS[q.channel]) throw bad('Bad channel'); f.channel = q.channel; }
    if (q.party) f.party = String(q.party).slice(0, 120);
    if (q.deleted === '1') {
      if (user.role !== 'admin') throw new HttpError(403, 'Only an admin can see deleted entries');
      f.deleted = true;
    }
    return f;
  }

  function canChange(user, entry, settings) {
    if (entry.deletedAt) return false;
    if (user.role === 'admin') return true;
    if (entry.createdBy !== user.id) return false;
    return Date.now() - Date.parse(entry.createdAt) <= settings.staffEditHours * 3600000;
  }

  api.get('/entries', (req, res) => {
    const settings = getSettings(db);
    const { entries, truncated } = stock.findEntries(db, filtersFrom(req.query, req.user), 500);
    for (const e of entries) e.canEdit = canChange(req.user, e, settings);
    res.json({ entries, truncated });
  });

  api.get('/entries/:id', (req, res) => {
    const e = stock.getEntry(db, toInt(req.params.id));
    if (!e || (e.deletedAt && req.user.role !== 'admin')) throw new HttpError(404, 'Entry not found');
    e.canEdit = canChange(req.user, e, getSettings(db));
    const history = db.prepare(`SELECT at, user_name AS userName, action, summary FROM audit
      WHERE entity = 'entry' AND entity_id = ? ORDER BY id`).all(e.id);
    res.json({ entry: e, history });
  });

  const fmt = (n) => Number(n).toLocaleString('en-IN');

  /**
   * Safety checks before a change to stock. Throws 422 when staff would take stock
   * below zero, or 409 listing what needs a "yes, save it" from the user.
   */
  function safetyChecks(req, { type, items, excludeId, previousTotal, row, deleting }) {
    const settings = getSettings(db);
    const confirmed = new Set(Array.isArray(req.body?.confirm) ? req.body.confirm : []);
    const needs = [];

    const current = stock.stockLevels(db);
    const base = excludeId ? stock.stockLevels(db, { excludeId }) : current;
    const short = [];
    for (const f of FLAVOURS) {
      const after = base[f.code] + (deleting ? 0 : SIGN[type] * items[f.code]);
      if (after < 0 && after < current[f.code]) {
        short.push(type === 'out'
          ? `${f.name}: ${fmt(Math.max(base[f.code], 0))} in stock, this needs ${fmt(items[f.code])}`
          : `${f.name} would go to ${fmt(after)}`);
      }
    }
    if (short.length) {
      const message = `Not enough stock. ${short.join('. ')}.`;
      if (req.user.role !== 'admin') {
        throw new HttpError(422, `${message} Please check the cans and ask the admin.`, { code: 'NEGATIVE_STOCK' });
      }
      needs.push({ code: 'NEGATIVE_STOCK', message: `${message} Save anyway?` });
    }

    if (!deleting) {
      const total = sumItems(items);
      const limit = type === 'in' ? settings.largeInCans : settings.largeOutCans;
      if (total > limit && total !== previousTotal) {
        needs.push({ code: 'LARGE_QTY', message: `This is ${fmt(total)} cans, which is a lot. Is that right?` });
      }
      if (type === 'in') {
        const dup = db.prepare(`SELECT id FROM entries WHERE type = 'in' AND deleted_at IS NULL
          AND batch_no = ? COLLATE NOCASE AND id <> ?`).get(row.batch_no, excludeId || 0);
        if (dup) needs.push({ code: 'DUPLICATE_BATCH', message: `Batch ${row.batch_no} was already added. Add it again?` });
      }
    }

    const open = needs.filter((n) => !confirmed.has(n.code));
    if (open.length) throw new HttpError(409, 'Please confirm', { needsConfirm: open });
  }

  function describe(e) {
    const where = e.type === 'out'
      ? `${e.channelName}${e.party ? ` · ${e.party}` : ''}`
      : e.type === 'in' ? `batch ${e.batchNo}` : `from ${e.party}`;
    return `${TYPE_LABEL[e.type].toLowerCase()} #${e.id}: ${fmt(e.total)} cans, ${where}`;
  }

  const FIELD_LABELS = {
    date: 'Date', batchNo: 'Batch', mfgDate: 'Mfg date', expiryDate: 'Expiry', channelName: 'Channel',
    party: 'Party', refNo: 'Order/ref no', courier: 'Courier', reason: 'Reason', notes: 'Notes',
    packText: 'Packs',
  };

  function diffText(a, b) {
    const parts = [];
    for (const [k, label] of Object.entries(FIELD_LABELS)) {
      if ((a[k] ?? '') !== (b[k] ?? '')) parts.push(`${label}: "${a[k] ?? ''}" → "${b[k] ?? ''}"`);
    }
    for (const f of FLAVOURS) {
      if (a.items[f.code] !== b.items[f.code]) parts.push(`${f.name}: ${a.items[f.code]} → ${b.items[f.code]}`);
    }
    return parts.join('; ') || 'no changes';
  }

  const snapshot = (e) => {
    const { canEdit, ...rest } = e;
    return rest;
  };

  function writeItems(entryId, items) {
    db.prepare('DELETE FROM entry_items WHERE entry_id = ?').run(entryId);
    const ins = db.prepare('INSERT INTO entry_items (entry_id, flavour, cans) VALUES (?, ?, ?)');
    for (const f of FLAVOUR_CODES) if (items[f] > 0) ins.run(entryId, f, items[f]);
  }

  const COLS = ['date', 'batch_no', 'mfg_date', 'expiry_date', 'category', 'channel', 'party', 'ref_no', 'courier', 'reason', 'notes', 'lines'];

  api.post('/entries', (req, res) => {
    const type = req.body?.type;
    if (!TYPE_LABEL[type]) throw bad('Unknown entry type');
    const { row, items } = stock.normaliseEntry(type, req.body);
    const entry = tx(db, () => {
      safetyChecks(req, { type, items, row });
      const r = db.prepare(`INSERT INTO entries (type, ${COLS.join(', ')}, created_by, created_at)
        VALUES (?, ${COLS.map(() => '?').join(', ')}, ?, ?)`)
        .run(type, ...COLS.map((c) => row[c]), req.user.id, nowIso());
      const id = Number(r.lastInsertRowid);
      writeItems(id, items);
      const e = stock.getEntry(db, id);
      audit(req.user, 'create', 'entry', id, `Added ${describe(e)}`, null, snapshot(e));
      return e;
    });
    res.json({ entry, stock: stock.stockLevels(db) });
  });

  function loadForChange(req) {
    const before = stock.getEntry(db, toInt(req.params.id));
    if (!before || before.deletedAt) throw new HttpError(404, 'Entry not found');
    if (!canChange(req.user, before, getSettings(db))) {
      throw new HttpError(403, 'You can only change your own recent entries. Ask the admin.');
    }
    return before;
  }

  api.put('/entries/:id', (req, res) => {
    const entry = tx(db, () => {
      const before = loadForChange(req);
      const { row, items } = stock.normaliseEntry(before.type, req.body);
      safetyChecks(req, { type: before.type, items, row, excludeId: before.id, previousTotal: before.total });
      db.prepare(`UPDATE entries SET ${COLS.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`)
        .run(...COLS.map((c) => row[c]), req.user.id, nowIso(), before.id);
      writeItems(before.id, items);
      const after = stock.getEntry(db, before.id);
      audit(req.user, 'update', 'entry', before.id, `Edited ${describe(after)} — ${diffText(before, after)}`,
        snapshot(before), snapshot(after));
      return after;
    });
    res.json({ entry, stock: stock.stockLevels(db) });
  });

  api.post('/entries/:id/delete', (req, res) => {
    tx(db, () => {
      const before = loadForChange(req);
      if (before.type !== 'out') {
        safetyChecks(req, { type: before.type, items: before.items, excludeId: before.id, deleting: true });
      }
      db.prepare('UPDATE entries SET deleted_by = ?, deleted_at = ? WHERE id = ?').run(req.user.id, nowIso(), before.id);
      audit(req.user, 'delete', 'entry', before.id, `Deleted ${describe(before)}`, snapshot(before), null);
    });
    res.json({ ok: true, stock: stock.stockLevels(db) });
  });

  // ---------------- physical stock counts ----------------

  function latestCounts(limit) {
    const rows = db.prepare(`SELECT c.id, c.date, c.notes, c.created_at AS createdAt, u.name AS byName
      FROM counts c LEFT JOIN users u ON u.id = c.created_by ORDER BY c.date DESC, c.id DESC LIMIT ?`).all(limit);
    const items = db.prepare('SELECT flavour, counted, calculated FROM count_items WHERE count_id = ?');
    return rows.map((r) => {
      const counted = zeroItems(); const calculated = zeroItems(); const diff = zeroItems();
      for (const it of items.all(r.id)) {
        if (!(it.flavour in counted)) continue;
        counted[it.flavour] = Number(it.counted);
        calculated[it.flavour] = Number(it.calculated);
        diff[it.flavour] = counted[it.flavour] - calculated[it.flavour];
      }
      return { ...r, counted, calculated, diff, totalDiff: sumItems(diff) };
    });
  }

  api.get('/counts', (_req, res) => res.json(latestCounts(200)));

  api.post('/counts', (req, res) => {
    const date = req.body?.date;
    if (!isDate(date)) throw bad('Choose a date');
    if (date > today()) throw bad("Date can't be in the future");
    const counted = stock.parseItems(req.body?.counted, 'Count');
    const notes = cleanText(req.body?.notes, 1000, 'Notes');
    const id = tx(db, () => {
      const calculated = stock.stockLevels(db, { upTo: date });
      const r = db.prepare('INSERT INTO counts (date, notes, created_by, created_at) VALUES (?, ?, ?, ?)')
        .run(date, notes, req.user.id, nowIso());
      const cid = Number(r.lastInsertRowid);
      const ins = db.prepare('INSERT INTO count_items (count_id, flavour, counted, calculated) VALUES (?, ?, ?, ?)');
      for (const f of FLAVOUR_CODES) ins.run(cid, f, counted[f], calculated[f]);
      const diffs = FLAVOURS.map((f) => `${f.name} ${counted[f.code] - calculated[f.code] >= 0 ? '+' : ''}${counted[f.code] - calculated[f.code]}`);
      audit(req.user, 'create', 'count', cid, `Stock count for ${date}: ${diffs.join(', ')}`, null, { date, counted, calculated });
      return cid;
    });
    res.json({ count: latestCounts(1000).find((c) => c.id === id) });
  });

  api.post('/counts/:id/delete', admin, (req, res) => {
    const id = toInt(req.params.id);
    const c = db.prepare('SELECT * FROM counts WHERE id = ?').get(id);
    if (!c) throw new HttpError(404, 'Count not found');
    tx(db, () => {
      db.prepare('DELETE FROM counts WHERE id = ?').run(id);
      audit(req.user, 'delete', 'count', id, `Deleted stock count for ${c.date}`);
    });
    res.json({ ok: true });
  });

  // ---------------- audit log (admin) ----------------

  function auditRows(limit) {
    return db.prepare(`SELECT id, at, user_name AS userName, action, entity, entity_id AS entityId, summary
      FROM audit ORDER BY id DESC LIMIT ?`).all(limit);
  }

  api.get('/audit', admin, (_req, res) => res.json(auditRows(500)));

  // ---------------- exports ----------------

  const fnames = FLAVOURS.map((f) => f.name);

  api.get('/export/entries.csv', (req, res) => {
    const f = filtersFrom(req.query, req.user);
    const { entries } = stock.findEntries(db, f);
    sendCsv(res, `uncanned-entries-${today()}.csv`, [
      'Entry ID', 'Date', 'Type', 'Category', 'Channel', 'Party', ...fnames, 'Total cans', 'Packs entered',
      'Batch no', 'Mfg date', 'Expiry date', 'Order / invoice / PO / challan no', 'Courier', 'Return reason',
      'Notes', 'Entered by', 'Entered at', 'Last edited by', 'Last edited at',
      ...(f.deleted ? ['Deleted by', 'Deleted at'] : []),
    ], entries.map((e) => [
      e.id, e.date, TYPE_LABEL[e.type], e.category ? CATEGORIES.find((c) => c.code === e.category)?.name : '',
      e.channelName, e.party, ...FLAVOUR_CODES.map((c) => e.items[c]), e.total, e.packText,
      e.batchNo, e.mfgDate, e.expiryDate, e.refNo, e.courier, e.reason, e.notes,
      e.createdByName, e.createdAt, e.updatedByName, e.updatedAt,
      ...(f.deleted ? [e.deletedByName, e.deletedAt] : []),
    ]));
  });

  api.get('/export/summary.csv', (req, res) => {
    const range = monthRange(req.query.month);
    if (!range) throw bad('Choose a month');
    const s = stock.monthlySummary(db, range);
    const row = (label, items, sign = '') => [label, ...FLAVOUR_CODES.map((c) => `${sign}${items[c]}`), `${sign}${sumItems(items)}`];
    sendCsv(res, `uncanned-summary-${req.query.month}.csv`, ['', ...fnames, 'Total'], [
      row(`Opening stock (${s.from})`, s.opening),
      row('Cans in (batches)', s.received),
      row('Returns', s.returns),
      ...s.byChannel.map((c) => row(`Out: ${c.name}`, c.items)),
      row('Total out', s.out),
      row(`Closing stock (${s.to})`, s.closing),
      [],
      ['Out by category', 'Cans', '% of out'],
      ...s.split.map((c) => [c.name, c.total, `${c.pct}%`]),
    ]);
  });

  api.get('/export/batches.csv', (_req, res) => {
    const { batches } = { batches: stock.batchView(db, getSettings(db)) };
    sendCsv(res, `uncanned-batches-${today()}.csv`, [
      'Batch no', 'Date received', 'Mfg date', 'Expiry date', 'Days to expiry', 'Status',
      ...fnames.map((n) => `${n} received`), 'Total received',
      ...fnames.map((n) => `${n} left (est.)`), 'Total left (est.)', 'Notes',
    ], batches.map((b) => [
      b.batchNo, b.date, b.mfgDate, b.expiryDate, b.daysLeft, b.status,
      ...FLAVOUR_CODES.map((c) => b.received[c]), b.receivedTotal,
      ...FLAVOUR_CODES.map((c) => b.left[c]), b.leftTotal, b.notes,
    ]));
  });

  api.get('/export/counts.csv', (_req, res) => {
    sendCsv(res, `uncanned-stock-counts-${today()}.csv`, [
      'Date', 'Counted by', ...fnames.flatMap((n) => [`${n} counted`, `${n} in app`, `${n} difference`]),
      'Total difference', 'Notes',
    ], latestCounts(100000).map((c) => [
      c.date, c.byName, ...FLAVOUR_CODES.flatMap((f) => [c.counted[f], c.calculated[f], c.diff[f]]), c.totalDiff, c.notes,
    ]));
  });

  api.get('/export/audit.csv', admin, (_req, res) => {
    sendCsv(res, `uncanned-change-log-${today()}.csv`, ['When', 'Who', 'Action', 'What', 'ID', 'Details'],
      auditRows(1_000_000).map((a) => [a.at, a.userName, a.action, a.entity, a.entityId, a.summary]));
  });

  // Full database copy for safe keeping.
  api.get('/backup', admin, (_req, res, next) => {
    const file = path.join(os.tmpdir(), `uinv-backup-${crypto.randomBytes(6).toString('hex')}.db`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    res.download(file, `uncanned-inventory-backup-${today()}.db`, (err) => {
      fs.rm(file, { force: true }, () => {});
      if (err && !res.headersSent) next(err);
    });
  });

  // PR items (UNcubes, tote bags, keychains…) — same rules, separate stock.
  mountMerch(api, { db, audit, canChange, admin });

  api.use((_req, _res, next) => next(new HttpError(404, 'Not found')));

  // eslint-disable-next-line no-unused-vars
  api.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json(err.body);
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Too much data' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
  });

  return api;
}

module.exports = { buildApi };
