'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBackup, encrypt, decrypt } = require('../server/backup');
const { openDb } = require('../server/db');

// A tiny in-memory imitation of the GitHub releases API.
function fakeGitHub() {
  const assets = []; let nextId = 1; let release = null;
  const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o, text: async () => JSON.stringify(o), arrayBuffer: async () => new ArrayBuffer(0) });
  const fn = async (url, opts = {}) => {
    const m = opts.method || 'GET';
    if (url.endsWith('/releases/tags/db-backup')) return release ? json({ ...release, assets: assets.map(({ blob, ...a }) => a) }) : json({}, 404);
    if (url.endsWith('/releases') && m === 'POST') { release = { id: 7 }; return json(release, 201); }
    if (url.includes('uploads.github.com') && m === 'POST') { const name = /name=(.+)$/.exec(url)[1]; assets.push({ id: nextId++, name, blob: Buffer.from(opts.body) }); return json({}, 201); }
    if (m === 'DELETE') { const id = Number(url.split('/').pop()); assets.splice(assets.findIndex((a) => a.id === id), 1); return json({}, 204); }
    const dl = /releases\/assets\/(\d+)$/.exec(url);
    if (dl) { const a = assets.find((x) => x.id === Number(dl[1])); return { ok: true, status: 200, arrayBuffer: async () => a.blob.buffer.slice(a.blob.byteOffset, a.blob.byteOffset + a.blob.length) }; }
    throw new Error('unexpected ' + m + ' ' + url);
  };
  fn.assets = assets;
  return fn;
}

test('encryption round trip and tamper detection', () => {
  const blob = encrypt(Buffer.from('secret data'), 'pw');
  assert.equal(decrypt(blob, 'pw').toString(), 'secret data');
  assert.throws(() => decrypt(blob, 'wrong'));
  blob[blob.length - 1] ^= 1;
  assert.throws(() => decrypt(blob, 'pw'));
});

test('a wiped server gets its accounts back from the backup', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spb-'));
  const dbPath = path.join(dir, 'a', 'studypath.db');
  fs.mkdirSync(path.dirname(dbPath));
  const gh = fakeGitHub();
  const cfg = { dbPath, backupToken: 't', backupRepo: 'me/private', backupKey: 'long-secret', backupIntervalSec: 60 };

  const b1 = createBackup(cfg, gh);
  assert.equal(await b1.restoreIfMissing(), false); // nothing yet
  const db1 = openDb(dbPath);
  db1.prepare("INSERT INTO users (name,email,pass_hash,level,created_at) VALUES ('Ada','ada@x.co','h','Self-learner',1)").run();
  b1.attach(db1);
  await new Promise((r) => setTimeout(r, 100));
  await b1.backupNow(true);
  db1.prepare("INSERT INTO users (name,email,pass_hash,level,created_at) VALUES ('Bo','bo@x.co','h','Self-learner',2)").run();
  await b1.stop(); // shutdown backup captures the latest change
  db1.close();
  assert.ok(gh.assets.length >= 1 && gh.assets.length <= 2);
  assert.ok(!gh.assets[0].blob.toString('latin1').includes('ada@x.co'), 'backup must be encrypted');

  fs.rmSync(path.dirname(dbPath), { recursive: true }); // Render wipes the disk
  fs.mkdirSync(path.dirname(dbPath));
  const b2 = createBackup(cfg, gh);
  assert.equal(await b2.restoreIfMissing(), true);
  const db2 = openDb(dbPath);
  assert.deepEqual(db2.prepare('SELECT email FROM users ORDER BY id').all().map((r) => r.email), ['ada@x.co', 'bo@x.co']);
  db2.close();
});

test('does not start empty if a backup exists but cannot be read', async () => {
  const gh = fakeGitHub();
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'spb-')), 'x.db');
  const good = createBackup({ dbPath, backupToken: 't', backupRepo: 'me/p', backupKey: 'k1', backupIntervalSec: 60 }, gh);
  const db = openDb(dbPath);
  good.attach(db);
  await new Promise((r) => setTimeout(r, 150));
  await good.backupNow(true);
  db.close();
  fs.rmSync(dbPath);
  const bad = createBackup({ dbPath, backupToken: 't', backupRepo: 'me/p', backupKey: 'WRONG', backupIntervalSec: 60 }, gh);
  await assert.rejects(bad.restoreIfMissing(), /Refusing to start/);
});
