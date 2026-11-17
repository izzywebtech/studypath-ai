'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const { createApp } = require('../server/index');
const { openDb } = require('../server/db');
const { loadConfig } = require('../server/config');
const { verifyGoogleIdToken, resetCache } = require('../server/google');

const CLIENT = 'client-123.apps.googleusercontent.com';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const fakeFetch = async () => ({ ok: true, json: async () => ({ keys: [jwk] }) });
function idToken(over = {}, key = privateKey) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const body = b({ iss: 'https://accounts.google.com', aud: CLIENT, sub: 'g-1', email: 'Grace@Example.com', email_verified: true, name: 'Grace H', exp: Math.floor(Date.now() / 1000) + 600, ...over });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

let server, base, mails = [];
before(async () => {
  const db = openDb(':memory:');
  const config = { ...loadConfig({}), publicDir: path.join(__dirname, '..', 'public'), googleClientId: CLIENT, publicUrl: 'https://study.example.com' };
  const app = createApp({
    db, config,
    mail: async (_c, m) => { mails.push(m); return { sent: true }; },
    googleVerify: (t, id) => { resetCache(); return verifyGoogleIdToken(t, id, { fetchImpl: fakeFetch }); }
  });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const post = (p, body, cookie) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });

test('google token verification accepts good tokens and rejects bad ones', async () => {
  resetCache();
  const ok = await verifyGoogleIdToken(idToken(), CLIENT, { fetchImpl: fakeFetch });
  assert.equal(ok.email, 'grace@example.com');
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  for (const [label, t] of [
    ['forged signature', idToken({}, other)],
    ['wrong audience', idToken({ aud: 'x' })],
    ['expired', idToken({ exp: 1 })],
    ['unverified email', idToken({ email_verified: false })],
    ['wrong issuer', idToken({ iss: 'https://evil.com' })]
  ]) {
    resetCache();
    await assert.rejects(verifyGoogleIdToken(t, CLIENT, { fetchImpl: fakeFetch }), undefined, label);
  }
});

test('google sign-in creates an account, then links to the same one', async () => {
  const r = await post('/api/google', { credential: idToken() });
  assert.equal(r.status, 200);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const me = await (await fetch(base + '/api/me', { headers: { Cookie: cookie } })).json();
  assert.equal(me.user.email, 'grace@example.com');
  const again = await post('/api/google', { credential: idToken() });
  assert.equal(again.status, 200);
  assert.equal((await post('/api/google', { credential: 'junk' })).status, 401);
  const pw = await post('/api/login', { email: 'grace@example.com', password: 'anything123' });
  assert.equal(pw.status, 401); // Google-only account has no usable password
  const csp = (await fetch(base + '/')).headers.get('content-security-policy');
  assert.match(csp, /accounts\.google\.com\/gsi\/client/);
});

test('forgot and reset password flow', async () => {
  await post('/api/signup', { name: 'Ada', email: 'ada@example.com', password: 'oldpassword1' });
  mails = [];
  const unknown = await (await post('/api/forgot', { email: 'nobody@example.com' })).json();
  const known = await (await post('/api/forgot', { email: 'ada@example.com' })).json();
  assert.equal(unknown.message, known.message); // no account enumeration
  assert.equal(mails.length, 1);
  const token = /reset=([\w-]+)/.exec(mails[0].text)[1];
  assert.match(mails[0].text, /^Hi Ada[\s\S]*https:\/\/study\.example\.com\/\?reset=/);
  assert.equal((await post('/api/reset', { token: 'wrong', password: 'newpassword1' })).status, 400);
  assert.equal((await post('/api/reset', { token, password: 'short' })).status, 400);
  assert.equal((await post('/api/reset', { token, password: 'newpassword1' })).status, 200);
  assert.equal((await post('/api/reset', { token, password: 'another12345' })).status, 400); // single use
  assert.equal((await post('/api/login', { email: 'ada@example.com', password: 'oldpassword1' })).status, 401);
  assert.equal((await post('/api/login', { email: 'ada@example.com', password: 'newpassword1' })).status, 200);
});
