'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { today } = require('./util');

const KEEP = 30;

/** Copies the database to dir once a day and keeps the last 30 copies. */
function startBackups(db, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const run = () => {
    try {
      const file = path.join(dir, `inventory-${today()}.db`);
      if (!fs.existsSync(file)) db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
      const old = fs.readdirSync(dir).filter((f) => /^inventory-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
      for (const f of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(dir, f));
    } catch (err) {
      console.error('Daily backup failed:', err.message);
    }
  };
  run();
  setInterval(run, 60 * 60 * 1000).unref(); // check hourly; writes once per day
}

module.exports = { startBackups };
