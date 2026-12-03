'use strict';

const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const { openDb } = require('./src/db');
const { buildApi } = require('./src/routes');
const { startBackups } = require('./src/backup');

function createApp({ dbFile }) {
  const db = openDb(dbFile);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind Cloudflare Tunnel / Railway, so req.secure works

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'");
    next();
  });

  app.use('/api', buildApi(db));
  app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
  }));
  return { app, db };
}

if (require.main === module) {
  const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const { app, db } = createApp({ dbFile: path.join(dataDir, 'inventory.db') });
  startBackups(db, path.join(dataDir, 'backups'));
  const port = Number(process.env.PORT) || 3410;
  app.listen(port, () => console.log(`Uncanned inventory running on http://localhost:${port} (data in ${dataDir})`));
}

module.exports = { createApp };
