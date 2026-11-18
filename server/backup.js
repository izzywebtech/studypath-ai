'use strict';
// Keeps the SQLite database alive on hosts with no persistent disk (for example Render's free plan).
// It saves an encrypted snapshot as a release asset in a PRIVATE GitHub repository and restores it on start.
// Zero dependencies: GitHub REST API over fetch, AES-256-GCM from node:crypto.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const TAG = 'db-backup';
const MAGIC = Buffer.from('SPB1');
const API = 'https://api.github.com';

function deriveKey(passphrase) {
  return crypto.scryptSync(passphrase, 'studypath-backup-v1', 32);
}
function encrypt(buf, passphrase) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', deriveKey(passphrase), iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), body]);
}
function decrypt(buf, passphrase) {
  if (buf.length < 32 || !buf.subarray(0, 4).equals(MAGIC)) throw new Error('Not a StudyPath backup');
  const d = crypto.createDecipheriv('aes-256-gcm', deriveKey(passphrase), buf.subarray(4, 16));
  d.setAuthTag(buf.subarray(16, 32));
  return Buffer.concat([d.update(buf.subarray(32)), d.final()]);
}

function createBackup(config, fetchImpl = fetch) {
  const enabled = !!(config.backupToken && config.backupRepo && config.backupKey);
  const state = { enabled, lastOk: null, lastError: null };
  if (!enabled) return { enabled, state, restoreIfMissing: async () => false, attach() {}, stop: async () => {} };

  const gh = async (url, opts = {}) => {
    const res = await fetchImpl(url, {
      ...opts,
      headers: {
        Authorization: `Bearer ${config.backupToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'StudyPathAI-backup',
        ...(opts.headers || {})
      },
      signal: AbortSignal.timeout(30_000)
    });
    return res;
  };
  const must = async (res, what) => {
    if (!res.ok) throw new Error(`${what} failed: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 160)}`);
    return res;
  };

  async function getRelease(create) {
    const url = `${API}/repos/${config.backupRepo}/releases/tags/${TAG}`;
    let res = await gh(url);
    if (res.status === 404 && create) {
      res = await must(
        await gh(`${API}/repos/${config.backupRepo}/releases`, {
          method: 'POST',
          body: JSON.stringify({ tag_name: TAG, name: 'Encrypted database backups', body: 'Encrypted snapshots written by StudyPath AI. Do not edit.', prerelease: true })
        }),
        'create release'
      );
    }
    if (res.status === 404) return null;
    return (await must(res, 'read release')).json();
  }

  const listAssets = (release) =>
    (release.assets || []).filter((a) => /^studypath-\d+\.enc$/.test(a.name)).sort((a, b) => (a.name < b.name ? 1 : -1));

  async function restoreIfMissing() {
    if (fs.existsSync(config.dbPath)) return false;
    try {
      const release = await getRelease(false);
      const latest = release && listAssets(release)[0];
      if (!latest) {
        console.log('[backup] no earlier backup found; starting with an empty database');
        return false;
      }
      const res = await must(await gh(`${API}/repos/${config.backupRepo}/releases/assets/${latest.id}`, { headers: { Accept: 'application/octet-stream' } }), 'download backup');
      const data = decrypt(Buffer.from(await res.arrayBuffer()), config.backupKey);
      fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
      fs.writeFileSync(config.dbPath, data);
      console.log(`[backup] restored database from ${latest.name} (${data.length} bytes)`);
      return true;
    } catch (err) {
      // Never start empty and then overwrite a good backup with it.
      state.lastError = err.message;
      console.error('[backup] RESTORE FAILED:', err.message);
      throw new Error('Backup restore failed. Refusing to start with an empty database. ' + err.message);
    }
  }

  let db = null;
  let lastChanges = -1;
  let busy = false;
  let timer = null;

  async function backupNow(force = false) {
    if (!db || busy) return false;
    const n = db.prepare('SELECT total_changes() AS n').get().n;
    if (!force && n === lastChanges) return false;
    busy = true;
    const tmp = path.join(os.tmpdir(), `sp-${crypto.randomBytes(6).toString('hex')}.db`);
    try {
      db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
      const blob = encrypt(fs.readFileSync(tmp), config.backupKey);
      const release = await getRelease(true);
      const name = `studypath-${Date.now()}.enc`;
      await must(
        await gh(`https://uploads.github.com/repos/${config.backupRepo}/releases/${release.id}/assets?name=${name}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: blob
        }),
        'upload backup'
      );
      for (const old of listAssets(release).slice(1)) await gh(`${API}/repos/${config.backupRepo}/releases/assets/${old.id}`, { method: 'DELETE' }).catch(() => {});
      lastChanges = n;
      state.lastOk = Date.now();
      state.lastError = null;
      return true;
    } catch (err) {
      state.lastError = err.message;
      console.error('[backup] failed:', err.message);
      return false;
    } finally {
      fs.rmSync(tmp, { force: true });
      busy = false;
    }
  }

  function attach(database) {
    db = database;
    lastChanges = db.prepare('SELECT total_changes() AS n').get().n;
    backupNow(true); // first snapshot right after start, so a fresh deploy is protected immediately
    timer = setInterval(() => backupNow(false), Math.max(15, config.backupIntervalSec) * 1000);
    timer.unref();
  }

  async function stop() {
    clearInterval(timer);
    while (busy) await new Promise((r) => setTimeout(r, 200));
    await backupNow(false);
  }

  return { enabled, state, restoreIfMissing, attach, stop, backupNow };
}

module.exports = { createBackup, encrypt, decrypt };
