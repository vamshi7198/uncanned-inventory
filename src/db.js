'use strict';

const { DatabaseSync } = require('node:sqlite');
const { DEFAULT_SETTINGS } = require('./config');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
  pin_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One row per batch received ('in'), shipment ('out') or return ('return').
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('in', 'out', 'return')),
  date TEXT NOT NULL,
  batch_no TEXT,
  mfg_date TEXT,
  expiry_date TEXT,
  category TEXT,
  channel TEXT,
  party TEXT,
  ref_no TEXT,
  courier TEXT,
  reason TEXT,
  notes TEXT,
  lines TEXT,               -- JSON: how a shipment was entered (loose cans / packs)
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT,
  deleted_by INTEGER REFERENCES users(id),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_entries_date ON entries(date);
CREATE INDEX IF NOT EXISTS idx_entries_type ON entries(type, date);
CREATE INDEX IF NOT EXISTS idx_entries_party ON entries(party);

-- Cans per flavour for each entry. Always a positive count; the entry type gives the sign.
CREATE TABLE IF NOT EXISTS entry_items (
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  flavour TEXT NOT NULL,
  cans INTEGER NOT NULL CHECK (cans >= 0),
  PRIMARY KEY (entry_id, flavour)
);

CREATE TABLE IF NOT EXISTS counts (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  notes TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS count_items (
  count_id INTEGER NOT NULL REFERENCES counts(id) ON DELETE CASCADE,
  flavour TEXT NOT NULL,
  counted INTEGER NOT NULL,
  calculated INTEGER NOT NULL,
  PRIMARY KEY (count_id, flavour)
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  user_id INTEGER,
  user_name TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  summary TEXT,
  before_json TEXT,
  after_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit(entity, entity_id);

-- ---------- PR items (merchandise), counted in pieces ----------
CREATE TABLE IF NOT EXISTS merch_items (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  low_stock INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS merch_entries (
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('in', 'out', 'return')),
  date TEXT NOT NULL,
  purpose TEXT,
  party TEXT,
  source TEXT,
  ref_no TEXT,
  reason TEXT,
  notes TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT,
  deleted_by INTEGER REFERENCES users(id),
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_merch_entries_date ON merch_entries(date);

CREATE TABLE IF NOT EXISTS merch_entry_items (
  entry_id INTEGER NOT NULL REFERENCES merch_entries(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES merch_items(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY (entry_id, item_id)
);

CREATE TABLE IF NOT EXISTS merch_counts (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  notes TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS merch_count_items (
  count_id INTEGER NOT NULL REFERENCES merch_counts(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES merch_items(id),
  counted INTEGER NOT NULL,
  calculated INTEGER NOT NULL,
  PRIMARY KEY (count_id, item_id)
);
`;

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function getSettings(db) {
  const out = structuredClone(DEFAULT_SETTINGS);
  for (const row of db.prepare('SELECT key, value FROM settings').all()) {
    try {
      const v = JSON.parse(row.value);
      if (row.key === 'lowStock') Object.assign(out.lowStock, v);
      else if (row.key in out) out[row.key] = v;
    } catch { /* ignore a corrupt row, keep the default */ }
  }
  return out;
}

function saveSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}

module.exports = { openDb, tx, getSettings, saveSetting };
