'use strict';

/*
  Stock data in and out of the database as JSON, so it can be kept in git.
  Users, PINs and login sessions are never exported.

    node scripts/data.js export [file]   default: seed/data.json
    node scripts/data.js import [file]   into an app that is set up but has no entries yet

  DATA_DIR picks the database folder, as for the app (default ./data).
*/

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDb, tx } = require('../src/db');

const ROOT = path.join(__dirname, '..');
const dbFile = path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'inventory.db');
const [, , command, fileArg] = process.argv;
const file = path.resolve(fileArg || path.join(ROOT, 'seed', 'data.json'));

// Tables and the columns that point at a user (stored by name in the export).
const TABLES = [
  { name: 'settings', userCols: [] },
  { name: 'entries', userCols: ['created_by', 'updated_by', 'deleted_by'] },
  { name: 'entry_items', userCols: [] },
  { name: 'counts', userCols: ['created_by'] },
  { name: 'count_items', userCols: [] },
  { name: 'merch_items', userCols: ['created_by'] },
  { name: 'merch_entries', userCols: ['created_by', 'updated_by', 'deleted_by'] },
  { name: 'merch_entry_items', userCols: [] },
  { name: 'merch_counts', userCols: ['created_by'] },
  { name: 'merch_count_items', userCols: [] },
  { name: 'audit', userCols: ['user_id'] },
];

function exportData() {
  if (!fs.existsSync(dbFile)) throw new Error(`No database at ${dbFile}`);
  const db = new DatabaseSync(dbFile, { readOnly: true });
  const names = new Map(db.prepare('SELECT id, name FROM users').all().map((u) => [u.id, u.name]));
  const out = { format: 'uncanned-inventory/1', exportedAt: new Date().toISOString(), tables: {} };
  for (const t of TABLES) {
    out.tables[t.name] = db.prepare(`SELECT * FROM ${t.name}`).all().map((row) => {
      const r = { ...row };
      for (const c of t.userCols) {
        if (r[c] !== null && r[c] !== undefined) r[c] = { user: names.get(r[c]) ?? null };
      }
      return r;
    });
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
  const n = (t) => out.tables[t].length;
  console.log(`Exported to ${file}`);
  console.log(`  ${n('entries')} can entries, ${n('counts')} can counts, ${n('merch_items')} PR items, ${n('merch_entries')} PR entries, ${n('audit')} change-log rows`);
}

function importData() {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data.format !== 'uncanned-inventory/1') throw new Error('Not an Uncanned inventory export');
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = openDb(dbFile);
  const users = db.prepare("SELECT id, name, role FROM users WHERE active = 1 ORDER BY role = 'admin' DESC, id").all();
  if (!users.length) throw new Error('Set up the app first (open it and create the admin), then import.');
  const used = ['entries', 'merch_items', 'merch_entries', 'counts'].filter((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n > 0);
  if (used.length) throw new Error(`This database already has data (${used.join(', ')}). Import only into a fresh install.`);

  const byName = new Map(users.map((u) => [u.name.toLowerCase(), u.id]));
  const fallback = users[0].id; // first admin owns rows whose person doesn't exist here
  const userId = (v) => (v && typeof v === 'object' ? (byName.get(String(v.user || '').toLowerCase()) ?? fallback) : v);

  tx(db, () => {
    for (const t of TABLES) {
      const rows = data.tables[t.name] || [];
      for (const row of rows) {
        const r = { ...row };
        if (t.name === 'audit') delete r.id; // the fresh install already has its own change-log rows
        for (const c of t.userCols) if (r[c] !== null && r[c] !== undefined) r[c] = t.name === 'audit' && typeof r[c] === 'object' ? (byName.get(String(r[c].user || '').toLowerCase()) ?? null) : userId(r[c]);
        const cols = Object.keys(r);
        const verb = t.name === 'settings' ? 'INSERT OR REPLACE' : 'INSERT';
        db.prepare(`${verb} INTO ${t.name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => r[c]));
      }
    }
  });
  db.close();
  console.log(`Imported ${file} into ${dbFile}`);
}

try {
  if (command === 'export') exportData();
  else if (command === 'import') importData();
  else { console.log('Usage: node scripts/data.js export|import [file]'); process.exitCode = 1; }
} catch (err) {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
}
