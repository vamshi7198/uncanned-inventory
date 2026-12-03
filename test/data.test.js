'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createApp } = require('../server');
const { today, addDays } = require('../src/util');

const script = path.join(__dirname, '..', 'scripts', 'data.js');
const run = (cmd, dataDir, file) => execFileSync(process.execPath,
  ['--disable-warning=ExperimentalWarning', script, cmd, file], { env: { ...process.env, DATA_DIR: dataDir }, encoding: 'utf8' });

async function start(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const { app } = createApp({ dbFile: path.join(dataDir, 'inventory.db') });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  };
  return { server, call };
}

test('export then import into a fresh install gives the same stock, without PINs', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uinv-data-'));
  const day = today();
  const a = await start(path.join(tmp, 'a'));
  await a.call('POST', '/setup', { name: 'Vamshi', pin: '246810' });
  await a.call('POST', '/entries', { type: 'in', date: day, batchNo: 'Batch-1', mfgDate: addDays(day, -5), expiryDate: addDays(day, 150), items: { MB: 240, OS: 120, GL: 96 } });
  await a.call('POST', '/entries', { type: 'out', date: day, channel: 'website', party: 'Order 1', lines: [{ kind: 'pack', size: 6, mode: 'single', flavour: 'MB', packs: 2 }] });
  await a.call('POST', '/merch/items', { name: 'UNcube', openingQty: 40 });
  const before = (await a.call('GET', '/dashboard')).data.stock;
  a.server.close();

  const file = path.join(tmp, 'data.json');
  run('export', path.join(tmp, 'a'), file);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /Batch-1/);
  assert.doesNotMatch(text, /scrypt|pin_hash|token_hash/);

  const b = await start(path.join(tmp, 'b'));
  await b.call('POST', '/setup', { name: 'Vamshi', pin: '999999' });
  run('import', path.join(tmp, 'b'), file);
  assert.deepEqual((await b.call('GET', '/dashboard')).data.stock, before);
  assert.equal((await b.call('GET', '/merch/items')).data[0].stock, 40);
  const hist = (await b.call('GET', '/entries?type=in')).data.entries;
  assert.equal(hist[0].createdByName, 'Vamshi');
  // A second import is refused, so nothing is doubled.
  assert.throws(() => run('import', path.join(tmp, 'b'), file));
  b.server.close();
});
