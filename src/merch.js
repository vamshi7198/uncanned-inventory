'use strict';

/* PR items (merchandise): UNcubes, tote bags, keychains and anything else the team adds.
   Same rules as cans: stock = received - sent out + returned, counted in pieces per item. */

const {
  MERCH_PURPOSE_GROUPS, MERCH_PURPOSES, MERCH_PARTY_OPTIONAL, MERCH_RETURN_REASONS,
} = require('./config');
const { tx, getSettings } = require('./db');
const {
  HttpError, bad, today, isDate, monthRange, toInt, cleanText,
} = require('./util');
const { sendCsv } = require('./csv');

const TYPE_LABEL = { in: 'Stock in', out: 'Sent out', return: 'Return' };
const SIGN = { in: 1, out: -1, return: 1 };
const MAX_QTY = 10_000_000;
const fmt = (n) => Number(n).toLocaleString('en-IN');

/** "Tote Bags", "tote-bag" and "totebag" all count as the same name. */
const nameKey = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/s$/, '');

function mountMerch(api, { db, audit, canChange, admin }) {
  const nowIso = () => new Date().toISOString();

  // ---------------- stock maths ----------------

  function stockMap(opts = {}) {
    let sql = `SELECT i.item_id AS id, SUM(CASE e.type WHEN 'out' THEN -i.qty ELSE i.qty END) AS n
      FROM merch_entry_items i JOIN merch_entries e ON e.id = i.entry_id WHERE e.deleted_at IS NULL`;
    const p = [];
    if (opts.before) { sql += ' AND e.date < ?'; p.push(opts.before); }
    if (opts.upTo) { sql += ' AND e.date <= ?'; p.push(opts.upTo); }
    if (opts.excludeId) { sql += ' AND e.id <> ?'; p.push(opts.excludeId); }
    sql += ' GROUP BY i.item_id';
    const m = new Map();
    for (const r of db.prepare(sql).all(...p)) m.set(r.id, Number(r.n));
    return m;
  }

  function allItems() {
    const stock = stockMap();
    return db.prepare('SELECT id, name, low_stock, active, created_at FROM merch_items ORDER BY active DESC, name COLLATE NOCASE')
      .all()
      .map((r) => {
        const s = stock.get(r.id) || 0;
        return {
          id: r.id, name: r.name, lowStock: r.low_stock, active: Boolean(r.active), createdAt: r.created_at,
          stock: s, low: Boolean(r.active) && r.low_stock > 0 && s < r.low_stock,
        };
      });
  }

  const itemName = (id) => db.prepare('SELECT name FROM merch_items WHERE id = ?').get(id)?.name || `Item ${id}`;

  function outSummary(from, to) {
    const rows = db.prepare(`
      SELECT e.purpose, i.item_id, m.name, SUM(i.qty) AS n
      FROM merch_entries e JOIN merch_entry_items i ON i.entry_id = e.id JOIN merch_items m ON m.id = i.item_id
      WHERE e.deleted_at IS NULL AND e.type = 'out' AND e.date >= ? AND e.date <= ?
      GROUP BY e.purpose, i.item_id`).all(from, to);
    const byItem = new Map();
    const byPurpose = new Map();
    let total = 0;
    for (const r of rows) {
      const n = Number(r.n);
      total += n;
      if (!byItem.has(r.item_id)) byItem.set(r.item_id, { itemId: r.item_id, name: r.name, qty: 0, byPurpose: {} });
      const it = byItem.get(r.item_id);
      it.qty += n;
      it.byPurpose[r.purpose] = (it.byPurpose[r.purpose] || 0) + n;
      byPurpose.set(r.purpose, (byPurpose.get(r.purpose) || 0) + n);
    }
    const split = MERCH_PURPOSE_GROUPS.map((g) => {
      const t = g.purposes.reduce((s, p) => s + (byPurpose.get(p.code) || 0), 0);
      return { group: g.code, name: g.name, total: t, pct: total ? Math.round((t / total) * 1000) / 10 : 0 };
    });
    return {
      from, to, total,
      byItem: [...byItem.values()].sort((a, b) => b.qty - a.qty),
      byPurpose: [...byPurpose.entries()]
        .map(([code, n]) => ({ purpose: code, name: MERCH_PURPOSES[code]?.name || code, group: MERCH_PURPOSES[code]?.group || 'other', total: n }))
        .sort((a, b) => b.total - a.total),
      split,
    };
  }

  // ---------------- reading entries ----------------

  const SELECT = `
    SELECT e.*, cu.name AS created_by_name, uu.name AS updated_by_name, du.name AS deleted_by_name
    FROM merch_entries e
    LEFT JOIN users cu ON cu.id = e.created_by
    LEFT JOIN users uu ON uu.id = e.updated_by
    LEFT JOIN users du ON du.id = e.deleted_by`;

  function shape(rows) {
    const byEntry = new Map(rows.map((r) => [r.id, []]));
    const ids = [...byEntry.keys()];
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const q = `SELECT i.entry_id, i.item_id, i.qty, m.name FROM merch_entry_items i JOIN merch_items m ON m.id = i.item_id
        WHERE i.entry_id IN (${chunk.map(() => '?').join(',')}) ORDER BY m.name COLLATE NOCASE`;
      for (const r of db.prepare(q).all(...chunk)) byEntry.get(r.entry_id).push({ itemId: r.item_id, name: r.name, qty: Number(r.qty) });
    }
    return rows.map((r) => {
      const items = byEntry.get(r.id);
      return {
        id: r.id, type: r.type, date: r.date, purpose: r.purpose,
        purposeName: r.purpose ? (MERCH_PURPOSES[r.purpose]?.name || r.purpose) : null,
        party: r.party, source: r.source, refNo: r.ref_no, reason: r.reason, notes: r.notes,
        items, total: items.reduce((t, x) => t + x.qty, 0),
        createdBy: r.created_by, createdByName: r.created_by_name, createdAt: r.created_at,
        updatedByName: r.updated_by_name, updatedAt: r.updated_at,
        deletedByName: r.deleted_by_name, deletedAt: r.deleted_at,
      };
    });
  }

  function getEntry(id) {
    const row = db.prepare(`${SELECT} WHERE e.id = ?`).get(id);
    return row ? shape([row])[0] : null;
  }

  function filtersFrom(q, user) {
    const f = {};
    if (q.from) { if (!isDate(q.from)) throw bad('Bad start date'); f.from = q.from; }
    if (q.to) { if (!isDate(q.to)) throw bad('Bad end date'); f.to = q.to; }
    if (q.type) { if (!TYPE_LABEL[q.type]) throw bad('Bad entry type'); f.type = q.type; }
    if (q.item) { f.item = toInt(q.item); if (!f.item) throw bad('Bad item'); }
    if (q.group) { if (!MERCH_PURPOSE_GROUPS.some((g) => g.code === q.group)) throw bad('Bad purpose'); f.group = q.group; }
    if (q.purpose) { if (!MERCH_PURPOSES[q.purpose]) throw bad('Bad purpose'); f.purpose = q.purpose; }
    if (q.party) f.party = String(q.party).slice(0, 120);
    if (q.deleted === '1') {
      if (user.role !== 'admin') throw new HttpError(403, 'Only an admin can see deleted entries');
      f.deleted = true;
    }
    return f;
  }

  function findEntries(f, limit = null) {
    const where = [f.deleted ? 'e.deleted_at IS NOT NULL' : 'e.deleted_at IS NULL'];
    const p = [];
    if (f.from) { where.push('e.date >= ?'); p.push(f.from); }
    if (f.to) { where.push('e.date <= ?'); p.push(f.to); }
    if (f.type) { where.push('e.type = ?'); p.push(f.type); }
    if (f.purpose) { where.push('e.purpose = ?'); p.push(f.purpose); }
    if (f.group) {
      const codes = MERCH_PURPOSE_GROUPS.find((g) => g.code === f.group).purposes.map((x) => x.code);
      where.push(`e.purpose IN (${codes.map(() => '?').join(',')})`);
      p.push(...codes);
    }
    if (f.party) { where.push("e.party LIKE ? ESCAPE '\\'"); p.push(`%${f.party.replace(/[\\%_]/g, '\\$&')}%`); }
    if (f.item) { where.push('EXISTS (SELECT 1 FROM merch_entry_items x WHERE x.entry_id = e.id AND x.item_id = ?)'); p.push(f.item); }
    let sql = `${SELECT} WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.id DESC`;
    if (limit) { sql += ' LIMIT ?'; p.push(limit + 1); }
    const rows = db.prepare(sql).all(...p);
    const truncated = limit ? rows.length > limit : false;
    return { entries: shape(truncated ? rows.slice(0, limit) : rows), truncated };
  }

  // ---------------- validating input ----------------

  function parseItems(raw, allowInactive = new Set()) {
    if (!Array.isArray(raw) || raw.length === 0) throw bad('Add at least one item');
    if (raw.length > 100) throw bad('Too many items (max 100)');
    const merged = new Map();
    for (const [i, line] of raw.entries()) {
      const id = toInt(line?.itemId);
      const item = id ? db.prepare('SELECT id, name, active FROM merch_items WHERE id = ?').get(id) : null;
      if (!item) throw bad(`Line ${i + 1}: choose the item`);
      if (!item.active && !allowInactive.has(id)) throw bad(`${item.name} is switched off. Ask the admin to switch it back on.`);
      const qty = toInt(line.qty);
      if (qty === null || qty < 1 || qty > MAX_QTY) throw bad(`Enter how many ${item.name}`);
      merged.set(id, (merged.get(id) || 0) + qty);
    }
    return merged;
  }

  function normalise(type, b = {}, previous = null) {
    if (!isDate(b.date)) throw bad('Date: choose a date');
    if (b.date > today()) throw bad("Date can't be in the future");
    const row = {
      date: b.date, purpose: null, party: null, source: null, ref_no: null, reason: null,
      notes: cleanText(b.notes, 1000, 'Notes'),
    };
    if (type === 'in') {
      row.source = cleanText(b.source, 120, 'Supplier / source');
      row.ref_no = cleanText(b.refNo, 80, 'Invoice / PO number');
    } else if (type === 'out') {
      if (!MERCH_PURPOSES[b.purpose]) throw bad('Choose what the items are for');
      row.purpose = b.purpose;
      row.party = cleanText(b.party, 120, 'Party name');
      if (!row.party && !MERCH_PARTY_OPTIONAL.has(b.purpose)) throw bad('Enter who the items are going to');
      row.ref_no = cleanText(b.refNo, 80, 'Reference number');
    } else if (type === 'return') {
      row.party = cleanText(b.party, 120, 'Party name');
      if (!row.party) throw bad('Enter who returned the items');
      row.reason = cleanText(b.reason, 120, 'Reason');
      if (!row.reason) throw bad('Choose a reason');
    } else {
      throw bad('Unknown entry type');
    }
    const prevIds = new Set(previous ? previous.items.map((x) => x.itemId) : []);
    return { row, items: parseItems(b.items, prevIds) };
  }

  /** Same checks as cans: no going below zero for staff, confirm big numbers. */
  function safetyChecks(req, { type, items, excludeId, previous, deleting }) {
    const settings = getSettings(db);
    const confirmed = new Set(Array.isArray(req.body?.confirm) ? req.body.confirm : []);
    const needs = [];
    const current = stockMap();
    const base = excludeId ? stockMap({ excludeId }) : current;
    const ids = new Set([...(items ? items.keys() : []), ...(previous ? previous.items.map((x) => x.itemId) : [])]);
    const short = [];
    for (const id of ids) {
      const qty = deleting ? 0 : (items.get(id) || 0);
      const after = (base.get(id) || 0) + SIGN[type] * qty;
      if (after < 0 && after < (current.get(id) || 0)) {
        short.push(type === 'out'
          ? `${itemName(id)}: ${fmt(Math.max(base.get(id) || 0, 0))} in stock, this needs ${fmt(qty)}`
          : `${itemName(id)} would go to ${fmt(after)}`);
      }
    }
    if (short.length) {
      const message = `Not enough stock. ${short.join('. ')}.`;
      if (req.user.role !== 'admin') {
        throw new HttpError(422, `${message} Please check and ask the admin.`, { code: 'NEGATIVE_STOCK' });
      }
      needs.push({ code: 'NEGATIVE_STOCK', message: `${message} Save anyway?` });
    }
    if (!deleting) {
      const total = [...items.values()].reduce((t, n) => t + n, 0);
      if (total > settings.largeMerchQty && total !== previous?.total) {
        needs.push({ code: 'LARGE_QTY', message: `This is ${fmt(total)} pieces, which is a lot. Is that right?` });
      }
    }
    const open = needs.filter((n) => !confirmed.has(n.code));
    if (open.length) throw new HttpError(409, 'Please confirm', { needsConfirm: open });
  }

  function describe(e) {
    const list = e.items.map((x) => `${fmt(x.qty)} ${x.name}`).join(', ');
    const where = e.type === 'out' ? `${e.purposeName}${e.party ? ` · ${e.party}` : ''}`
      : e.type === 'in' ? (e.source ? `from ${e.source}` : 'stock in') : `from ${e.party}`;
    return `PR ${TYPE_LABEL[e.type].toLowerCase()} #${e.id}: ${list} (${where})`;
  }

  function diffText(a, b) {
    const labels = { date: 'Date', purposeName: 'Purpose', party: 'Party', source: 'Source', refNo: 'Ref no', reason: 'Reason', notes: 'Notes' };
    const parts = [];
    for (const [k, label] of Object.entries(labels)) {
      if ((a[k] ?? '') !== (b[k] ?? '')) parts.push(`${label}: "${a[k] ?? ''}" → "${b[k] ?? ''}"`);
    }
    const qa = new Map(a.items.map((x) => [x.itemId, x]));
    const qb = new Map(b.items.map((x) => [x.itemId, x]));
    for (const id of new Set([...qa.keys(), ...qb.keys()])) {
      const x = qa.get(id)?.qty || 0; const y = qb.get(id)?.qty || 0;
      if (x !== y) parts.push(`${(qb.get(id) || qa.get(id)).name}: ${x} → ${y}`);
    }
    return parts.join('; ') || 'no changes';
  }

  const snapshot = ({ canEdit, ...rest }) => rest;

  function writeItems(entryId, items) {
    db.prepare('DELETE FROM merch_entry_items WHERE entry_id = ?').run(entryId);
    const ins = db.prepare('INSERT INTO merch_entry_items (entry_id, item_id, qty) VALUES (?, ?, ?)');
    for (const [id, qty] of items) ins.run(entryId, id, qty);
  }

  const COLS = ['date', 'purpose', 'party', 'source', 'ref_no', 'reason', 'notes'];

  function insertEntry(type, row, items, user) {
    const r = db.prepare(`INSERT INTO merch_entries (type, ${COLS.join(', ')}, created_by, created_at)
      VALUES (?, ${COLS.map(() => '?').join(', ')}, ?, ?)`).run(type, ...COLS.map((c) => row[c]), user.id, nowIso());
    const id = Number(r.lastInsertRowid);
    writeItems(id, items);
    const e = getEntry(id);
    audit(user, 'create', 'merch_entry', id, `Added ${describe(e)}`, null, snapshot(e));
    return e;
  }

  const stockObject = () => Object.fromEntries(stockMap());

  // ---------------- routes: items ----------------

  api.get('/merch/config', (_req, res) => {
    res.json({ purposeGroups: MERCH_PURPOSE_GROUPS, partyOptional: [...MERCH_PARTY_OPTIONAL], returnReasons: MERCH_RETURN_REASONS });
  });

  api.get('/merch/items', (_req, res) => res.json(allItems()));

  // Anyone can add a new item, with the stock they have of it right now.
  api.post('/merch/items', (req, res) => {
    const name = cleanText(req.body?.name, 60, 'Item name');
    if (!name) throw bad('Enter the item name');
    const openingQty = toInt(req.body?.openingQty ?? 0);
    if (openingQty === null || openingQty < 0 || openingQty > MAX_QTY) throw bad('Enter how many you have now (0 or more)');
    let lowStock = 0;
    if (req.body?.lowStock !== undefined && req.body.lowStock !== '') {
      lowStock = toInt(req.body.lowStock);
      if (lowStock === null || lowStock < 0 || lowStock > MAX_QTY) throw bad('Low-stock level must be 0 or more');
    }
    const result = tx(db, () => {
      const key = nameKey(name);
      const same = db.prepare('SELECT name FROM merch_items').all().find((r) => nameKey(r.name) === key);
      if (same) throw bad(`"${same.name}" is already in the list. Choose it instead of adding it again.`);
      const r = db.prepare('INSERT INTO merch_items (name, low_stock, created_by, created_at) VALUES (?, ?, ?, ?)')
        .run(name, lowStock, req.user.id, nowIso());
      const id = Number(r.lastInsertRowid);
      audit(req.user, 'create', 'merch_item', id, `Added PR item "${name}"${openingQty ? ` with ${fmt(openingQty)} in stock` : ''}`);
      let entry = null;
      if (openingQty > 0) {
        entry = insertEntry('in', {
          date: today(), purpose: null, party: null, source: 'Opening stock (new item)', ref_no: null, reason: null, notes: null,
        }, new Map([[id, openingQty]]), req.user);
      }
      return { item: allItems().find((x) => x.id === id), entry };
    });
    res.json(result);
  });

  api.put('/merch/items/:id', admin, (req, res) => {
    const id = toInt(req.params.id);
    const it = db.prepare('SELECT * FROM merch_items WHERE id = ?').get(id);
    if (!it) throw new HttpError(404, 'Item not found');
    const b = req.body || {};
    const next = { name: it.name, low_stock: it.low_stock, active: it.active };
    const changes = [];
    if (b.name !== undefined) {
      const name = cleanText(b.name, 60, 'Item name');
      if (!name) throw bad('Enter the item name');
      const clash = db.prepare('SELECT id, name FROM merch_items WHERE id <> ?').all(id).find((r) => nameKey(r.name) === nameKey(name));
      if (clash) throw bad(`"${clash.name}" already exists`);
      if (name !== it.name) { changes.push(`renamed "${it.name}" to "${name}"`); next.name = name; }
    }
    if (b.lowStock !== undefined) {
      const n = toInt(b.lowStock);
      if (n === null || n < 0 || n > MAX_QTY) throw bad('Low-stock level must be 0 or more');
      if (n !== it.low_stock) { changes.push(`low-stock level ${it.low_stock} → ${n}`); next.low_stock = n; }
    }
    if (b.active !== undefined && Boolean(b.active) !== Boolean(it.active)) {
      changes.push(b.active ? 'switched on' : 'switched off'); next.active = b.active ? 1 : 0;
    }
    if (changes.length) {
      tx(db, () => {
        db.prepare('UPDATE merch_items SET name = ?, low_stock = ?, active = ? WHERE id = ?').run(next.name, next.low_stock, next.active, id);
        audit(req.user, 'update', 'merch_item', id, `PR item "${it.name}": ${changes.join(', ')}`);
      });
    }
    res.json({ item: allItems().find((x) => x.id === id) });
  });

  // ---------------- routes: entries ----------------

  api.get('/merch/dashboard', (_req, res) => {
    const day = today();
    const items = allItems();
    res.json({
      today: day,
      items: items.filter((i) => i.active || i.stock !== 0),
      total: items.reduce((t, i) => t + i.stock, 0),
      low: items.filter((i) => i.low),
      todayOut: outSummary(day, day),
      monthOut: outSummary(`${day.slice(0, 7)}-01`, day),
      lastCount: latestCounts(1)[0] || null,
    });
  });

  api.get('/merch/parties', (_req, res) => {
    // Suggest names from both PR items and can shipments (the same influencers and events get both).
    const rows = db.prepare(`
      SELECT name, MAX(last) AS last, GROUP_CONCAT(DISTINCT tag) AS tags FROM (
        SELECT party AS name, date AS last, purpose AS tag FROM merch_entries WHERE deleted_at IS NULL AND party IS NOT NULL
        UNION ALL
        SELECT party AS name, date AS last, NULL AS tag FROM entries WHERE deleted_at IS NULL AND party IS NOT NULL
      ) GROUP BY name COLLATE NOCASE ORDER BY last DESC LIMIT 1000`).all();
    res.json(rows.map((r) => ({ name: r.name, last: r.last, channels: r.tags ? r.tags.split(',') : [] })));
  });

  api.get('/merch/entries', (req, res) => {
    const settings = getSettings(db);
    const { entries, truncated } = findEntries(filtersFrom(req.query, req.user), 500);
    for (const e of entries) e.canEdit = canChange(req.user, e, settings);
    res.json({ entries, truncated });
  });

  api.get('/merch/entries/:id', (req, res) => {
    const e = getEntry(toInt(req.params.id));
    if (!e || (e.deletedAt && req.user.role !== 'admin')) throw new HttpError(404, 'Entry not found');
    e.canEdit = canChange(req.user, e, getSettings(db));
    const history = db.prepare(`SELECT at, user_name AS userName, action, summary FROM audit
      WHERE entity = 'merch_entry' AND entity_id = ? ORDER BY id`).all(e.id);
    res.json({ entry: e, history });
  });

  api.post('/merch/entries', (req, res) => {
    const type = req.body?.type;
    if (!TYPE_LABEL[type]) throw bad('Unknown entry type');
    const { row, items } = normalise(type, req.body);
    const entry = tx(db, () => {
      safetyChecks(req, { type, items });
      return insertEntry(type, row, items, req.user);
    });
    res.json({ entry, stock: stockObject() });
  });

  function loadForChange(req) {
    const before = getEntry(toInt(req.params.id));
    if (!before || before.deletedAt) throw new HttpError(404, 'Entry not found');
    if (!canChange(req.user, before, getSettings(db))) {
      throw new HttpError(403, 'You can only change your own recent entries. Ask the admin.');
    }
    return before;
  }

  api.put('/merch/entries/:id', (req, res) => {
    const entry = tx(db, () => {
      const before = loadForChange(req);
      const { row, items } = normalise(before.type, req.body, before);
      safetyChecks(req, { type: before.type, items, excludeId: before.id, previous: before });
      db.prepare(`UPDATE merch_entries SET ${COLS.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`)
        .run(...COLS.map((c) => row[c]), req.user.id, nowIso(), before.id);
      writeItems(before.id, items);
      const after = getEntry(before.id);
      audit(req.user, 'update', 'merch_entry', before.id, `Edited ${describe(after)} — ${diffText(before, after)}`, snapshot(before), snapshot(after));
      return after;
    });
    res.json({ entry, stock: stockObject() });
  });

  api.post('/merch/entries/:id/delete', (req, res) => {
    tx(db, () => {
      const before = loadForChange(req);
      if (before.type !== 'out') safetyChecks(req, { type: before.type, excludeId: before.id, previous: before, deleting: true });
      db.prepare('UPDATE merch_entries SET deleted_by = ?, deleted_at = ? WHERE id = ?').run(req.user.id, nowIso(), before.id);
      audit(req.user, 'delete', 'merch_entry', before.id, `Deleted ${describe(before)}`, snapshot(before), null);
    });
    res.json({ ok: true, stock: stockObject() });
  });

  // ---------------- counts ----------------

  function latestCounts(limit) {
    const rows = db.prepare(`SELECT c.id, c.date, c.notes, c.created_at AS createdAt, u.name AS byName
      FROM merch_counts c LEFT JOIN users u ON u.id = c.created_by ORDER BY c.date DESC, c.id DESC LIMIT ?`).all(limit);
    const q = db.prepare(`SELECT ci.item_id, m.name, ci.counted, ci.calculated FROM merch_count_items ci
      JOIN merch_items m ON m.id = ci.item_id WHERE ci.count_id = ? ORDER BY m.name COLLATE NOCASE`);
    return rows.map((r) => {
      const lines = q.all(r.id).map((x) => ({
        itemId: x.item_id, name: x.name, counted: Number(x.counted), calculated: Number(x.calculated),
        diff: Number(x.counted) - Number(x.calculated),
      }));
      return { ...r, lines, mismatches: lines.filter((l) => l.diff !== 0).length };
    });
  }

  api.get('/merch/counts', (_req, res) => res.json(latestCounts(200)));

  api.post('/merch/counts', (req, res) => {
    const date = req.body?.date;
    if (!isDate(date)) throw bad('Choose a date');
    if (date > today()) throw bad("Date can't be in the future");
    const raw = req.body?.counted;
    if (!raw || typeof raw !== 'object' || !Object.keys(raw).length) throw bad('Enter the counts');
    const counted = new Map();
    for (const [k, v] of Object.entries(raw)) {
      const id = toInt(k);
      if (!id || !db.prepare('SELECT 1 FROM merch_items WHERE id = ?').get(id)) throw bad('Unknown item in the count');
      const n = toInt(v);
      if (n === null || n < 0 || n > MAX_QTY) throw bad(`Count for ${itemName(id)} must be 0 or more`);
      counted.set(id, n);
    }
    const notes = cleanText(req.body?.notes, 1000, 'Notes');
    const id = tx(db, () => {
      const calc = stockMap({ upTo: date });
      const r = db.prepare('INSERT INTO merch_counts (date, notes, created_by, created_at) VALUES (?, ?, ?, ?)')
        .run(date, notes, req.user.id, nowIso());
      const cid = Number(r.lastInsertRowid);
      const ins = db.prepare('INSERT INTO merch_count_items (count_id, item_id, counted, calculated) VALUES (?, ?, ?, ?)');
      const diffs = [];
      for (const [itemId, n] of counted) {
        const c = calc.get(itemId) || 0;
        ins.run(cid, itemId, n, c);
        if (n !== c) diffs.push(`${itemName(itemId)} ${n - c > 0 ? '+' : ''}${n - c}`);
      }
      audit(req.user, 'create', 'merch_count', cid, `PR items count for ${date}: ${diffs.length ? diffs.join(', ') : 'all match'}`);
      return cid;
    });
    res.json({ count: latestCounts(1000).find((c) => c.id === id) });
  });

  // ---------------- monthly summary ----------------

  function monthly(range) {
    const opening = stockMap({ before: range.start });
    const moves = db.prepare(`
      SELECT e.type, e.purpose, i.item_id, SUM(i.qty) AS n
      FROM merch_entries e JOIN merch_entry_items i ON i.entry_id = e.id
      WHERE e.deleted_at IS NULL AND e.date >= ? AND e.date <= ?
      GROUP BY e.type, e.purpose, i.item_id`).all(range.start, range.end);
    const items = allItems();
    const rows = new Map(items.map((it) => [it.id, {
      itemId: it.id, name: it.name, opening: opening.get(it.id) || 0, in: 0, returns: 0, out: 0, outByPurpose: {},
    }]));
    for (const m of moves) {
      const r = rows.get(m.item_id);
      if (!r) continue;
      const n = Number(m.n);
      if (m.type === 'in') r.in += n;
      else if (m.type === 'return') r.returns += n;
      else { r.out += n; r.outByPurpose[m.purpose] = (r.outByPurpose[m.purpose] || 0) + n; }
    }
    const list = [...rows.values()]
      .map((r) => ({ ...r, closing: r.opening + r.in + r.returns - r.out }))
      .filter((r) => r.opening || r.in || r.returns || r.out || r.closing);
    const used = new Set(list.flatMap((r) => Object.keys(r.outByPurpose)));
    const purposes = Object.values(MERCH_PURPOSES).filter((p) => used.has(p.code));
    return { from: range.start, to: range.end, items: list, purposes, out: outSummary(range.start, range.end) };
  }

  api.get('/merch/summary', (req, res) => {
    const range = monthRange(req.query.month);
    if (!range) throw bad('Choose a month');
    res.json(monthly(range));
  });

  // ---------------- exports ----------------

  api.get('/merch/export/entries.csv', (req, res) => {
    const f = filtersFrom(req.query, req.user);
    const { entries } = findEntries(f);
    // One row per item, so it can be filtered and pivoted in Excel.
    const rows = [];
    for (const e of entries) {
      for (const it of e.items) {
        rows.push([e.id, e.date, TYPE_LABEL[e.type], e.purposeName, e.party, it.name, e.type === 'out' ? -it.qty : it.qty,
          e.source, e.refNo, e.reason, e.notes, e.createdByName, e.createdAt, e.updatedByName, e.updatedAt,
          ...(f.deleted ? [e.deletedByName, e.deletedAt] : [])]);
      }
    }
    sendCsv(res, `uncanned-pr-items-entries-${today()}.csv`, [
      'Entry ID', 'Date', 'Type', 'Purpose', 'Party', 'Item', 'Quantity (+in / −out)', 'Supplier / source',
      'Ref / invoice no', 'Return reason', 'Notes', 'Entered by', 'Entered at', 'Last edited by', 'Last edited at',
      ...(f.deleted ? ['Deleted by', 'Deleted at'] : []),
    ], rows);
  });

  api.get('/merch/export/stock.csv', (_req, res) => {
    sendCsv(res, `uncanned-pr-items-stock-${today()}.csv`, ['Item', 'In stock', 'Low-stock level', 'Low?', 'Active'],
      allItems().map((i) => [i.name, i.stock, i.lowStock || '', i.low ? 'LOW' : '', i.active ? 'yes' : 'no']));
  });

  api.get('/merch/export/summary.csv', (req, res) => {
    const range = monthRange(req.query.month);
    if (!range) throw bad('Choose a month');
    const s = monthly(range);
    sendCsv(res, `uncanned-pr-items-summary-${req.query.month}.csv`,
      ['Item', `Opening (${s.from})`, 'In', 'Returns', ...s.purposes.map((p) => `Out: ${p.name}`), 'Total out', `Closing (${s.to})`],
      s.items.map((r) => [r.name, r.opening, r.in, r.returns, ...s.purposes.map((p) => r.outByPurpose[p.code] || 0), r.out, r.closing]));
  });

  api.get('/merch/export/counts.csv', (_req, res) => {
    const rows = [];
    for (const c of latestCounts(100000)) {
      for (const l of c.lines) rows.push([c.date, c.byName, l.name, l.counted, l.calculated, l.diff, c.notes]);
    }
    sendCsv(res, `uncanned-pr-items-counts-${today()}.csv`, ['Date', 'Counted by', 'Item', 'Counted', 'In app', 'Difference', 'Notes'], rows);
  });
}

module.exports = { mountMerch };
