'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');
const { today } = require('../src/util');

let server; let base; let dir;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uinv-merch-'));
  const { app } = createApp({ dbFile: path.join(dir, 'test.db') });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(() => {
  server.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may hold the WAL file */ }
});

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json()
      : new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
    return { status: res.status, data };
  };
}

const adminApi = client();
const staffApi = client();
const day = today();
const ids = {};

test('setup admin and staff', async () => {
  await adminApi('POST', '/setup', { name: 'Founder', pin: '123456' });
  await adminApi('POST', '/users', { name: 'Priya', role: 'staff', pin: '4321' });
  const priya = (await staffApi('GET', '/login-users')).data.find((u) => u.name === 'Priya');
  assert.equal((await staffApi('POST', '/login', { userId: priya.id, pin: '4321' })).status, 200);
});

test('staff can add new items, with the stock they have now', async () => {
  const a = await staffApi('POST', '/merch/items', { name: 'UNcube', openingQty: 50 });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  assert.equal(a.data.item.stock, 50);
  assert.ok(a.data.entry, 'an opening stock-in entry is created');
  ids.cube = a.data.item.id;
  const b = await staffApi('POST', '/merch/items', { name: 'Tote bag', openingQty: 0 });
  ids.tote = b.data.item.id;
  assert.equal(b.data.item.stock, 0);
  const c = await staffApi('POST', '/merch/items', { name: 'Keychain', openingQty: 200, lowStock: 50 });
  ids.key = c.data.item.id;
});

test('near-duplicate item names are refused', async () => {
  for (const name of ['UNcubes', 'tote-bags', 'KEY CHAIN']) {
    const r = await staffApi('POST', '/merch/items', { name });
    assert.equal(r.status, 400, name);
    assert.match(r.data.error, /already in the list/);
  }
});

test('stock in with several items', async () => {
  const r = await staffApi('POST', '/merch/entries', {
    type: 'in', date: day, source: 'PrintCo', refNo: 'PO-9',
    items: [{ itemId: ids.tote, qty: 100 }, { itemId: ids.cube, qty: 30 }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.stock[ids.tote], 100);
  assert.equal(r.data.stock[ids.cube], 80);
});

test('send out a PR kit; same item twice is merged', async () => {
  const r = await staffApi('POST', '/merch/entries', {
    type: 'out', date: day, purpose: 'influencer', party: '@bengaluru.eats',
    items: [{ itemId: ids.tote, qty: 1 }, { itemId: ids.key, qty: 2 }, { itemId: ids.tote, qty: 1 }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.entry.items.find((x) => x.itemId === ids.tote).qty, 2);
  assert.equal(r.data.stock[ids.tote], 98);
  assert.equal(r.data.stock[ids.key], 198);
});

test('party is required unless the purpose does not need one', async () => {
  const r = await staffApi('POST', '/merch/entries', { type: 'out', date: day, purpose: 'event', items: [{ itemId: ids.key, qty: 1 }] });
  assert.equal(r.status, 400);
  const ok = await staffApi('POST', '/merch/entries', { type: 'out', date: day, purpose: 'internal', items: [{ itemId: ids.key, qty: 1 }] });
  assert.equal(ok.status, 200);
});

test('staff cannot send out more than in stock', async () => {
  const r = await staffApi('POST', '/merch/entries', { type: 'out', date: day, purpose: 'event', party: 'Run club', items: [{ itemId: ids.cube, qty: 81 }] });
  assert.equal(r.status, 422);
  assert.match(r.data.error, /UNcube: 80 in stock/);
});

test('large quantities ask first', async () => {
  const r = await staffApi('POST', '/merch/entries', { type: 'in', date: day, items: [{ itemId: ids.key, qty: 500 }] });
  assert.equal(r.status, 409);
  assert.equal(r.data.needsConfirm[0].code, 'LARGE_QTY');
});

test('returns, dashboard and low-stock', async () => {
  await adminApi('PUT', `/merch/items/${ids.cube}`, { lowStock: 100 });
  const r = await staffApi('POST', '/merch/entries', { type: 'return', date: day, party: 'Run club', reason: 'Left over after event', items: [{ itemId: ids.tote, qty: 2 }] });
  assert.equal(r.status, 200);
  const d = (await staffApi('GET', '/merch/dashboard')).data;
  assert.equal(d.items.find((i) => i.id === ids.tote).stock, 100);
  assert.ok(d.low.some((i) => i.id === ids.cube)); // 80 < 100
  assert.equal(d.todayOut.total, 2 + 2 + 1);
  assert.equal(d.todayOut.split.find((s) => s.group === 'pr').total, 4);
});

test('only admin can rename or switch off items; switched-off items cannot be used', async () => {
  assert.equal((await staffApi('PUT', `/merch/items/${ids.tote}`, { name: 'Tote' })).status, 403);
  await adminApi('PUT', `/merch/items/${ids.tote}`, { active: false });
  const r = await staffApi('POST', '/merch/entries', { type: 'out', date: day, purpose: 'event', party: 'X', items: [{ itemId: ids.tote, qty: 1 }] });
  assert.equal(r.status, 400);
  await adminApi('PUT', `/merch/items/${ids.tote}`, { active: true });
});

test('edits are logged; history filters by item; CSV is one row per item', async () => {
  const kit = (await adminApi('GET', `/merch/entries?type=out&item=${ids.tote}`)).data.entries[0];
  const e = await staffApi('PUT', `/merch/entries/${kit.id}`, {
    date: day, purpose: 'influencer', party: '@bengaluru.eats', items: [{ itemId: ids.tote, qty: 3 }, { itemId: ids.key, qty: 2 }],
  });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  const detail = (await adminApi('GET', `/merch/entries/${kit.id}`)).data;
  assert.match(detail.history[1].summary, /Tote bag: 2 → 3/);
  const csv = (await adminApi('GET', '/merch/export/entries.csv?type=out&purpose=influencer')).data;
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 3); // header + tote + keychain
  assert.match(csv, /Tote bag,-3/);
});

test('monthly summary balances and count shows differences', async () => {
  const s = (await adminApi('GET', `/merch/summary?month=${day.slice(0, 7)}`)).data;
  for (const r of s.items) assert.equal(r.closing, r.opening + r.in + r.returns - r.out);
  const d = (await staffApi('GET', '/merch/dashboard')).data;
  const counted = Object.fromEntries(d.items.map((i) => [i.id, i.stock]));
  counted[ids.key] -= 4;
  const c = await staffApi('POST', '/merch/counts', { date: day, counted });
  assert.equal(c.status, 200);
  assert.equal(c.data.count.mismatches, 1);
  assert.equal(c.data.count.lines.find((l) => l.itemId === ids.key).diff, -4);
});
