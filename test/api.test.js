'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');
const { today, addDays } = require('../src/util');

let server; let base; let dir;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uinv-test-'));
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

const batch = (extra = {}) => ({
  type: 'in', date: day, batchNo: 'B-001', mfgDate: addDays(day, -10), expiryDate: addDays(day, 170),
  items: { MB: 1000, OS: 600, GL: 400 }, ...extra,
});

test('first run creates an admin; second setup is refused', async () => {
  assert.equal((await adminApi('GET', '/setup-status')).data.needsSetup, true);
  const r = await adminApi('POST', '/setup', { name: 'Founder', pin: '123456' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'admin');
  const again = await client()('POST', '/setup', { name: 'X', pin: '1111' });
  assert.equal(again.status, 409);
});

test('unauthenticated requests are refused', async () => {
  assert.equal((await client()('GET', '/dashboard')).status, 401);
});

test('admin adds staff, staff logs in with PIN', async () => {
  const add = await adminApi('POST', '/users', { name: 'Priya', role: 'staff', pin: '4321' });
  assert.equal(add.status, 200);
  const users = (await staffApi('GET', '/login-users')).data;
  const priya = users.find((u) => u.name === 'Priya');
  assert.equal((await staffApi('POST', '/login', { userId: priya.id, pin: '0000' })).status, 401);
  const ok = await staffApi('POST', '/login', { userId: priya.id, pin: '4321' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.role, 'staff');
  assert.equal((await staffApi('GET', '/users')).status, 403);
});

test('batch in raises stock', async () => {
  const r = await staffApi('POST', '/entries', batch());
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.stock, { MB: 1000, OS: 600, GL: 400 });
});

test('duplicate batch number asks for confirmation', async () => {
  const r = await staffApi('POST', '/entries', batch({ items: { MB: 10 } }));
  assert.equal(r.status, 409);
  assert.equal(r.data.needsConfirm[0].code, 'DUPLICATE_BATCH');
});

test('expiry must be after manufacture; future dates refused', async () => {
  const r = await staffApi('POST', '/entries', batch({ batchNo: 'B-X', expiryDate: addDays(day, -20) }));
  assert.equal(r.status, 400);
  const f = await staffApi('POST', '/entries', batch({ batchNo: 'B-Y', date: addDays(day, 3) }));
  assert.equal(f.status, 400);
});

test('shipment converts packs to cans', async () => {
  const r = await staffApi('POST', '/entries', {
    type: 'out', date: day, channel: 'blinkit', party: 'Blinkit Bengaluru DC', refNo: 'PO-77',
    lines: [
      { kind: 'pack', size: 6, mode: 'single', flavour: 'MB', packs: 10 }, // 60 MB
      { kind: 'pack', size: 12, mode: 'assorted', packs: 5, perPack: { MB: 4, OS: 4, GL: 4 } }, // 20 each
      { kind: 'loose', cans: { GL: 3 } },
    ],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.entry.items, { MB: 80, OS: 20, GL: 23 });
  assert.equal(r.data.entry.category, 'b2b');
  assert.match(r.data.entry.packText, /10 × 6-pack Mango Blaze/);
  assert.deepEqual(r.data.stock, { MB: 920, OS: 580, GL: 377 });
});

test('assorted pack contents must add up to the pack size', async () => {
  const r = await staffApi('POST', '/entries', {
    type: 'out', date: day, channel: 'website', party: 'Order 1',
    lines: [{ kind: 'pack', size: 6, mode: 'assorted', packs: 1, perPack: { MB: 2, OS: 2, GL: 1 } }],
  });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /add up to 6/);
});

test('staff cannot ship more than is in stock; admin can override', async () => {
  const body = { type: 'out', date: day, channel: 'distributor', party: 'Big Distro', lines: [{ kind: 'loose', cans: { GL: 400 } }] };
  const s = await staffApi('POST', '/entries', body);
  assert.equal(s.status, 422);
  assert.equal(s.data.code, 'NEGATIVE_STOCK');
  const a = await adminApi('POST', '/entries', body);
  assert.equal(a.status, 409);
  assert.ok(a.data.needsConfirm.some((n) => n.code === 'NEGATIVE_STOCK'));
});

test('large shipments need confirmation', async () => {
  const body = { type: 'out', date: day, channel: 'distributor', party: 'Big Distro', lines: [{ kind: 'loose', cans: { MB: 500 } }] };
  const r = await staffApi('POST', '/entries', body);
  assert.equal(r.status, 409);
  assert.equal(r.data.needsConfirm[0].code, 'LARGE_QTY');
  const ok = await staffApi('POST', '/entries', { ...body, confirm: ['LARGE_QTY'] });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.stock.MB, 420);
});

test('returns add stock back; samples count as free', async () => {
  const r = await staffApi('POST', '/entries', { type: 'return', date: day, party: 'Big Distro', reason: 'Unsold stock returned', items: { MB: 20 } });
  assert.equal(r.status, 200);
  assert.equal(r.data.stock.MB, 440);
  const s = await staffApi('POST', '/entries', {
    type: 'out', date: day, channel: 'sample_influencer', party: '@foodie',
    lines: [{ kind: 'pack', size: 3, mode: 'assorted', packs: 2, perPack: { MB: 1, OS: 1, GL: 1 } }],
  });
  assert.equal(s.status, 200);
});

test('dashboard shows stock, today out and the split', async () => {
  const d = (await adminApi('GET', '/dashboard')).data;
  assert.deepEqual(d.stock, { MB: 438, OS: 578, GL: 375 });
  assert.equal(d.todayOut.total, 80 + 20 + 23 + 500 + 6);
  const samples = d.todayOut.split.find((c) => c.category === 'samples');
  assert.equal(samples.total, 6);
  assert.ok(d.lowStock.some((l) => l.flavour === 'MB')); // 438 < default 500
});

test('edit is audited; staff cannot edit others\' entries', async () => {
  const list = (await adminApi('GET', '/entries?type=return')).data.entries;
  const ret = list[0];
  const e = await adminApi('PUT', `/entries/${ret.id}`, { date: day, party: 'Big Distro', reason: 'Unsold stock returned', items: { MB: 25 } });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  assert.equal(e.data.stock.MB, 443);
  const detail = (await adminApi('GET', `/entries/${ret.id}`)).data;
  assert.equal(detail.history.length, 2);
  assert.match(detail.history[1].summary, /Mango Blaze: 20 → 25/);
  assert.equal(detail.history[1].userName, 'Founder');

  const mine = await adminApi('POST', '/entries', { type: 'return', date: day, party: 'Cafe X', reason: 'Other', items: { OS: 1 } });
  const forbid = await staffApi('POST', `/entries/${mine.data.entry.id}/delete`, {});
  assert.equal(forbid.status, 403);
});

test('deleting a batch that would make stock negative is blocked for staff', async () => {
  const b = (await staffApi('GET', '/entries?type=in')).data.entries[0];
  const r = await staffApi('POST', `/entries/${b.id}/delete`, {});
  assert.equal(r.status, 422);
});

test('history filters and CSV export', async () => {
  const byParty = (await adminApi('GET', '/entries?party=distro')).data.entries;
  assert.ok(byParty.length >= 2);
  assert.ok(byParty.every((e) => /distro/i.test(e.party)));
  const byFlavour = (await adminApi('GET', '/entries?type=out&flavour=OS')).data.entries;
  assert.ok(byFlavour.every((e) => e.items.OS > 0));
  const csv = await adminApi('GET', '/export/entries.csv?type=out');
  assert.equal(csv.status, 200);
  assert.ok(csv.data.startsWith('﻿Entry ID,Date,Type'));
  assert.match(csv.data, /Blinkit Bengaluru DC/);
});

test('CSV neutralises formula-looking text', async () => {
  await staffApi('POST', '/entries', { type: 'return', date: day, party: '=HYPERLINK("x")', reason: 'Other', items: { GL: 1 } });
  const csv = (await adminApi('GET', '/export/entries.csv?type=return')).data;
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
});

test('monthly summary balances', async () => {
  const s = (await adminApi('GET', `/summary?month=${day.slice(0, 7)}`)).data;
  for (const f of ['MB', 'OS', 'GL']) {
    assert.equal(s.closing[f], s.opening[f] + s.received[f] + s.returns[f] - s.out[f]);
  }
  const d = (await adminApi('GET', '/dashboard')).data;
  assert.deepEqual(s.closing, d.stock);
});

test('stock count shows the difference from calculated stock', async () => {
  const d = (await staffApi('GET', '/dashboard')).data;
  const r = await staffApi('POST', '/counts', { date: day, counted: { MB: d.stock.MB - 2, OS: d.stock.OS, GL: d.stock.GL + 1 } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.count.diff, { MB: -2, OS: 0, GL: 1 });
});

test('batch view estimates what is left', async () => {
  await staffApi('POST', '/entries', batch({ batchNo: 'B-002', expiryDate: addDays(day, 30), items: { MB: 600 } }));
  const { batches } = (await adminApi('GET', '/batches')).data;
  const b2 = batches.find((b) => b.batchNo === 'B-002');
  assert.equal(b2.status, 'near'); // expires in 30 days, default warning is 60
  // B-002 expires first, so the 557 MB shipped (582 out - 25 returned) are assumed to come from it.
  assert.equal(b2.left.MB, 600 - 557);
  assert.equal(batches.find((b) => b.batchNo === 'B-001').left.MB, 1000);
});

test('non-JSON writes are rejected', async () => {
  const res = await fetch(`${base}/logout`, { method: 'POST', body: 'x', headers: { 'Content-Type': 'text/plain' } });
  assert.equal(res.status, 415);
});

test('wrong PIN five times locks the account for a while', async () => {
  const c = client();
  const users = (await c('GET', '/login-users')).data;
  const priya = users.find((u) => u.name === 'Priya');
  for (let i = 0; i < 5; i += 1) await c('POST', '/login', { userId: priya.id, pin: '9999' });
  const r = await c('POST', '/login', { userId: priya.id, pin: '4321' });
  assert.equal(r.status, 429);
});
