'use strict';

const {
  FLAVOURS, FLAVOUR_CODES, CHANNELS, CATEGORIES, PACK_SIZES, PARTY_OPTIONAL,
} = require('./config');
const {
  bad, today, isDate, toInt, cleanText, zeroItems, sumItems, daysBetween,
} = require('./util');

const FLAVOUR_NAME = Object.fromEntries(FLAVOURS.map((f) => [f.code, f.name]));
const MAX_CANS = 10_000_000;

// ---------- stock maths ----------

/**
 * Cans in stock per flavour: received - shipped + returned.
 * opts.before / opts.upTo limit by entry date; opts.excludeId leaves one entry out.
 */
function stockLevels(db, opts = {}) {
  let sql = `SELECT i.flavour AS f, SUM(CASE e.type WHEN 'out' THEN -i.cans ELSE i.cans END) AS n
    FROM entry_items i JOIN entries e ON e.id = i.entry_id
    WHERE e.deleted_at IS NULL`;
  const p = [];
  if (opts.before) { sql += ' AND e.date < ?'; p.push(opts.before); }
  if (opts.upTo) { sql += ' AND e.date <= ?'; p.push(opts.upTo); }
  if (opts.excludeId) { sql += ' AND e.id <> ?'; p.push(opts.excludeId); }
  sql += ' GROUP BY i.flavour';
  const s = zeroItems();
  for (const r of db.prepare(sql).all(...p)) if (r.f in s) s[r.f] = Number(r.n);
  return s;
}

/** Cans moved per flavour (and per channel for shipments) between two dates, inclusive. */
function movements(db, from, to) {
  const rows = db.prepare(`
    SELECT e.type, e.channel, i.flavour AS f, SUM(i.cans) AS n
    FROM entries e JOIN entry_items i ON i.entry_id = e.id
    WHERE e.deleted_at IS NULL AND e.date >= ? AND e.date <= ?
    GROUP BY e.type, e.channel, i.flavour`).all(from, to);
  const result = { in: zeroItems(), return: zeroItems(), out: zeroItems(), byChannel: {} };
  for (const r of rows) {
    if (!(r.f in result.in)) continue;
    result[r.type][r.f] += Number(r.n);
    if (r.type === 'out') {
      const ch = r.channel || 'unknown';
      result.byChannel[ch] ??= zeroItems();
      result.byChannel[ch][r.f] += Number(r.n);
    }
  }
  return result;
}

function channelRows(byChannel) {
  return Object.entries(byChannel)
    .map(([code, items]) => ({
      channel: code,
      name: CHANNELS[code]?.name || code,
      category: CHANNELS[code]?.category || 'other',
      items,
      total: sumItems(items),
    }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total);
}

function categorySplit(byChannel) {
  const totals = Object.fromEntries(CATEGORIES.map((c) => [c.code, zeroItems()]));
  for (const [code, items] of Object.entries(byChannel)) {
    const cat = CHANNELS[code]?.category || 'other';
    for (const f of FLAVOUR_CODES) totals[cat][f] += items[f];
  }
  const grand = CATEGORIES.reduce((t, c) => t + sumItems(totals[c.code]), 0);
  return CATEGORIES.map((c) => {
    const total = sumItems(totals[c.code]);
    return {
      category: c.code, name: c.name, items: totals[c.code], total,
      pct: grand ? Math.round((total / grand) * 1000) / 10 : 0,
    };
  });
}

function outSummary(db, from, to) {
  const m = movements(db, from, to);
  return {
    from, to,
    byFlavour: m.out,
    total: sumItems(m.out),
    byChannel: channelRows(m.byChannel),
    split: categorySplit(m.byChannel),
    returns: m.return,
    received: m.in,
  };
}

// ---------- batches ----------

/**
 * Every batch with cans received, plus an estimate of what is left of it, assuming
 * the earliest-expiring stock goes out first. Shipments don't record a batch, so
 * this is an estimate only.
 */
function batchView(db, settings, day = today()) {
  const batches = db.prepare(`
    SELECT e.id, e.date, e.batch_no, e.mfg_date, e.expiry_date, e.notes
    FROM entries e WHERE e.type = 'in' AND e.deleted_at IS NULL
    ORDER BY e.expiry_date, e.date, e.id`).all();
  const items = db.prepare(`
    SELECT i.entry_id, i.flavour, i.cans FROM entry_items i
    JOIN entries e ON e.id = i.entry_id WHERE e.type = 'in' AND e.deleted_at IS NULL`).all();
  const byEntry = new Map();
  for (const it of items) {
    if (!byEntry.has(it.entry_id)) byEntry.set(it.entry_id, zeroItems());
    if (it.flavour in byEntry.get(it.entry_id)) byEntry.get(it.entry_id)[it.flavour] = Number(it.cans);
  }

  const used = zeroItems();
  for (const r of db.prepare(`
      SELECT i.flavour AS f, SUM(CASE e.type WHEN 'out' THEN i.cans ELSE -i.cans END) AS n
      FROM entries e JOIN entry_items i ON i.entry_id = e.id
      WHERE e.deleted_at IS NULL AND e.type IN ('out', 'return') GROUP BY i.flavour`).all()) {
    if (r.f in used) used[r.f] = Math.max(0, Number(r.n));
  }

  const out = batches.map((b) => {
    const received = byEntry.get(b.id) || zeroItems();
    const left = zeroItems();
    for (const f of FLAVOUR_CODES) {
      const take = Math.min(received[f], used[f]);
      used[f] -= take;
      left[f] = received[f] - take;
    }
    const daysLeft = b.expiry_date ? daysBetween(day, b.expiry_date) : null;
    const leftTotal = sumItems(left);
    let status = 'ok';
    if (leftTotal === 0) status = 'used';
    else if (daysLeft !== null && daysLeft < 0) status = 'expired';
    else if (daysLeft !== null && daysLeft <= settings.nearExpiryDays) status = 'near';
    return {
      id: b.id, batchNo: b.batch_no, date: b.date, mfgDate: b.mfg_date, expiryDate: b.expiry_date,
      notes: b.notes, received, receivedTotal: sumItems(received), left, leftTotal, daysLeft, status,
    };
  });
  // Newest first for display.
  return out.sort((a, b) => (b.date.localeCompare(a.date)) || b.id - a.id);
}

// ---------- monthly summary ----------

function monthlySummary(db, range) {
  const opening = stockLevels(db, { before: range.start });
  const m = movements(db, range.start, range.end);
  const closing = zeroItems();
  for (const f of FLAVOUR_CODES) closing[f] = opening[f] + m.in[f] + m.return[f] - m.out[f];
  return {
    from: range.start,
    to: range.end,
    opening, received: m.in, returns: m.return, out: m.out, closing,
    byChannel: channelRows(m.byChannel),
    split: categorySplit(m.byChannel),
  };
}

// ---------- reading entries ----------

const ENTRY_SELECT = `
  SELECT e.*, cu.name AS created_by_name, uu.name AS updated_by_name, du.name AS deleted_by_name
  FROM entries e
  LEFT JOIN users cu ON cu.id = e.created_by
  LEFT JOIN users uu ON uu.id = e.updated_by
  LEFT JOIN users du ON du.id = e.deleted_by`;

function shapeEntry(row, items) {
  const its = items || zeroItems();
  return {
    id: row.id,
    type: row.type,
    date: row.date,
    batchNo: row.batch_no,
    mfgDate: row.mfg_date,
    expiryDate: row.expiry_date,
    category: row.category,
    channel: row.channel,
    channelName: row.channel ? (CHANNELS[row.channel]?.name || row.channel) : null,
    party: row.party,
    refNo: row.ref_no,
    courier: row.courier,
    reason: row.reason,
    notes: row.notes,
    lines: row.lines ? JSON.parse(row.lines) : null,
    packText: row.lines ? describeLines(JSON.parse(row.lines)) : null,
    items: its,
    total: sumItems(its),
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    updatedByName: row.updated_by_name,
    updatedAt: row.updated_at,
    deletedByName: row.deleted_by_name,
    deletedAt: row.deleted_at,
  };
}

function attachItems(db, rows) {
  const map = new Map(rows.map((r) => [r.id, zeroItems()]));
  const ids = [...map.keys()];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const q = `SELECT entry_id, flavour, cans FROM entry_items WHERE entry_id IN (${chunk.map(() => '?').join(',')})`;
    for (const it of db.prepare(q).all(...chunk)) {
      const m = map.get(it.entry_id);
      if (m && it.flavour in m) m[it.flavour] = Number(it.cans);
    }
  }
  return rows.map((r) => shapeEntry(r, map.get(r.id)));
}

function getEntry(db, id) {
  const row = db.prepare(`${ENTRY_SELECT} WHERE e.id = ?`).get(id);
  return row ? attachItems(db, [row])[0] : null;
}

/** Entries matching the history filters, newest first. */
function findEntries(db, f = {}, limit = null) {
  const where = [];
  const p = [];
  if (f.deleted) where.push('e.deleted_at IS NOT NULL');
  else where.push('e.deleted_at IS NULL');
  if (f.from) { where.push('e.date >= ?'); p.push(f.from); }
  if (f.to) { where.push('e.date <= ?'); p.push(f.to); }
  if (f.type) { where.push('e.type = ?'); p.push(f.type); }
  if (f.category) { where.push('e.category = ?'); p.push(f.category); }
  if (f.channel) { where.push('e.channel = ?'); p.push(f.channel); }
  if (f.party) { where.push("e.party LIKE ? ESCAPE '\\'"); p.push(`%${f.party.replace(/[\\%_]/g, '\\$&')}%`); }
  if (f.flavour) {
    where.push('EXISTS (SELECT 1 FROM entry_items x WHERE x.entry_id = e.id AND x.flavour = ? AND x.cans > 0)');
    p.push(f.flavour);
  }
  let sql = `${ENTRY_SELECT} WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.id DESC`;
  if (limit) { sql += ' LIMIT ?'; p.push(limit + 1); }
  const rows = db.prepare(sql).all(...p);
  const truncated = limit ? rows.length > limit : false;
  return { entries: attachItems(db, truncated ? rows.slice(0, limit) : rows), truncated };
}

// ---------- validating input ----------

function parseItems(raw, label = 'Cans') {
  const items = zeroItems();
  if (raw && typeof raw !== 'object') throw bad(`${label}: invalid`);
  for (const f of FLAVOUR_CODES) {
    const n = toInt(raw?.[f]);
    if (n === null || n < 0 || n > MAX_CANS) throw bad(`${label} for ${FLAVOUR_NAME[f]} must be a whole number of 0 or more`);
    items[f] = n;
  }
  return items;
}

/**
 * Shipment lines: loose cans, single-flavour packs or assorted packs.
 * Returns cleaned lines and the total cans per flavour.
 */
function parseLines(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw bad('Add at least one line of cans or packs');
  if (raw.length > 50) throw bad('Too many lines (max 50)');
  const items = zeroItems();
  const lines = raw.map((l, i) => {
    const n = i + 1;
    if (!l || typeof l !== 'object') throw bad(`Line ${n} is invalid`);
    if (l.kind === 'loose') {
      const cans = parseItems(l.cans, `Line ${n}`);
      if (sumItems(cans) === 0) throw bad(`Line ${n}: enter at least one can`);
      for (const f of FLAVOUR_CODES) items[f] += cans[f];
      return { kind: 'loose', cans };
    }
    if (l.kind === 'pack') {
      const size = toInt(l.size);
      if (!PACK_SIZES.includes(size)) throw bad(`Line ${n}: choose a pack size`);
      const packs = toInt(l.packs);
      if (packs === null || packs < 1 || packs > 1_000_000) throw bad(`Line ${n}: enter how many packs`);
      if (l.mode === 'single') {
        if (!FLAVOUR_CODES.includes(l.flavour)) throw bad(`Line ${n}: choose the flavour`);
        items[l.flavour] += size * packs;
        return { kind: 'pack', size, mode: 'single', flavour: l.flavour, packs };
      }
      if (l.mode === 'assorted') {
        const perPack = parseItems(l.perPack, `Line ${n}`);
        const inPack = sumItems(perPack);
        if (inPack !== size) throw bad(`Line ${n}: the cans in one assorted ${size}-pack must add up to ${size} (now ${inPack})`);
        for (const f of FLAVOUR_CODES) items[f] += perPack[f] * packs;
        return { kind: 'pack', size, mode: 'assorted', perPack, packs };
      }
      throw bad(`Line ${n}: choose single flavour or assorted`);
    }
    throw bad(`Line ${n} is invalid`);
  });
  return { lines, items };
}

function describeLines(lines) {
  if (!Array.isArray(lines)) return '';
  return lines.map((l) => {
    if (l.kind === 'loose') {
      const parts = FLAVOUR_CODES.filter((f) => l.cans[f]).map((f) => `${l.cans[f]} ${FLAVOUR_NAME[f]}`);
      return `Loose cans: ${parts.join(', ')}`;
    }
    if (l.mode === 'single') return `${l.packs} × ${l.size}-pack ${FLAVOUR_NAME[l.flavour]}`;
    const parts = FLAVOUR_CODES.filter((f) => l.perPack[f]).map((f) => `${l.perPack[f]} ${FLAVOUR_NAME[f]}`);
    return `${l.packs} × ${l.size}-pack assorted (${parts.join(' + ')} each)`;
  }).join('; ');
}

function checkDate(v, label, { notFuture = false } = {}) {
  if (!isDate(v)) throw bad(`${label}: choose a date`);
  if (notFuture && v > today()) throw bad(`${label} can't be in the future`);
  return v;
}

/** Turns a request body into a row for `entries` plus cans per flavour. */
function normaliseEntry(type, body) {
  const b = body || {};
  const row = {
    type,
    date: checkDate(b.date, 'Date', { notFuture: true }),
    batch_no: null, mfg_date: null, expiry_date: null, category: null, channel: null,
    party: null, ref_no: null, courier: null, reason: null, lines: null,
    notes: cleanText(b.notes, 1000, 'Notes'),
  };
  let items;

  if (type === 'in') {
    row.batch_no = cleanText(b.batchNo, 60, 'Batch number');
    if (!row.batch_no) throw bad('Enter the batch number');
    row.mfg_date = checkDate(b.mfgDate, 'Manufacturing date', { notFuture: true });
    row.expiry_date = checkDate(b.expiryDate, 'Expiry date');
    if (row.expiry_date <= row.mfg_date) throw bad('Expiry date must be after the manufacturing date');
    items = parseItems(b.items);
  } else if (type === 'out') {
    const ch = CHANNELS[b.channel];
    if (!ch) throw bad('Choose where the stock is going');
    row.channel = b.channel;
    row.category = ch.category;
    row.party = cleanText(b.party, 120, 'Party name');
    if (!row.party && !PARTY_OPTIONAL.has(b.channel)) throw bad('Enter the party name');
    row.ref_no = cleanText(b.refNo, 80, 'Order / invoice number');
    row.courier = cleanText(b.courier, 80, 'Courier');
    const parsed = parseLines(b.lines);
    row.lines = JSON.stringify(parsed.lines);
    items = parsed.items;
  } else if (type === 'return') {
    row.party = cleanText(b.party, 120, 'Party name');
    if (!row.party) throw bad('Enter who returned the cans');
    row.reason = cleanText(b.reason, 120, 'Reason');
    if (!row.reason) throw bad('Choose a reason');
    items = parseItems(b.items);
  } else {
    throw bad('Unknown entry type');
  }

  if (sumItems(items) === 0) throw bad('Enter at least one can');
  return { row, items };
}

module.exports = {
  FLAVOUR_NAME, stockLevels, outSummary, batchView, monthlySummary, getEntry, findEntries,
  normaliseEntry, parseItems, describeLines,
};
