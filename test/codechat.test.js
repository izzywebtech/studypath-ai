'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { createApp } = require('../server/index');
const { openDb } = require('../server/db');
const { loadConfig } = require('../server/config');
const { buildContents, collect } = require('../server/gemma');
const cc = require('../server/codecheck');

const BAD = '```js\nfunction add(a, b) {\n  return a + b;\n\nconsole.log(add(1, 2));\n```';
const GOOD = '```js\nfunction add(a, b) {\n  return a + b;\n}\nconsole.log(add(1, 2));\n```';
let calls = [];
let mode = 'repair';
const gemma = {
  buildContents,
  collect,
  stream({ contents }) {
    calls.push(contents);
    return (async function* () {
      if (mode === 'stubborn') yield BAD;
      else yield calls.length === 1 ? BAD : GOOD;
    })();
  }
};
let server, base, db;
before(async () => {
  db = openDb(':memory:');
  const config = { ...loadConfig({}), publicDir: path.join(__dirname, '..', 'public'), mock: false, apiKey: 'x', grounding: true };
  server = http.createServer(createApp({ db, config, gemma, grounding: async () => { throw new Error('grounding must be skipped for code'); } }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function session() {
  const r = await fetch(base + '/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ada', email: `a${Math.random()}@x.co`, password: 'password123' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const h = { 'Content-Type': 'application/json', Cookie: cookie };
  const chat = (await (await fetch(base + '/api/chats', { method: 'POST', headers: h })).json()).chat;
  return { h, chat };
}
async function send(s, content) {
  const res = await fetch(`${base}/api/chats/${s.chat.id}/messages`, { method: 'POST', headers: s.h, body: JSON.stringify({ content }) });
  const text = await res.text();
  return text.split('\n\n').filter(Boolean).map((b) => ({ ev: /event: (.+)/.exec(b)[1], data: JSON.parse(/data: (.+)/s.exec(b)[1]) }));
}

test('checker flags missing brace, accepts good code', () => {
  assert.equal(cc.checkCode('js', 'function f() {\n  if (x) {\n}').ok, false);
  assert.equal(cc.checkCode('js', 'const a = 1;').ok, true);
  assert.equal(cc.checkCode('json', '{"a":1,}').ok, false);
  assert.equal(cc.checkCode('html', '<div><span></div>').ok, false);
});

test('broken code in a reply is repaired and re-verified', async () => {
  calls = []; mode = 'repair';
  const s = await session();
  const ev = await send(s, 'Write an add function in JS');
  const names = ev.map((e) => e.ev);
  assert.ok(names.includes('checking') && names.includes('replace') && names.includes('checks'));
  assert.equal(ev.find((e) => e.ev === 'checks').data.results[0].ok, true);
  assert.match(JSON.stringify(calls[1]), /automated syntax checker/);
  const saved = await (await fetch(`${base}/api/chats/${s.chat.id}`, { headers: s.h })).json();
  assert.equal(saved.messages.at(-1).content, GOOD);
  assert.equal(saved.messages.at(-1).checks.repaired, 1);
});

test('unfixable code is reported honestly, not hidden', async () => {
  calls = []; mode = 'stubborn';
  const s = await session();
  const ev = await send(s, 'Write an add function in JS');
  const checks = ev.find((e) => e.ev === 'checks').data;
  assert.equal(checks.results[0].ok, false);
  assert.equal(checks.repaired, 2);
});

test('pasted code keeps its newlines and indentation, and the parser report reaches the model', async () => {
  calls = []; mode = 'repair';
  const s = await session();
  await send(s, 'Why does this fail?\n```js\nfunction add(a, b) {\n    return a + b;\n\nconsole.log(add(1,2));\n```');
  const sys = JSON.stringify(calls[0]);
  assert.match(sys, /AUTOMATED CHECK OF THE STUDENT/);
  assert.match(sys, /    return a \+ b;/);
});

test('transcribe validates type and size; works in mock mode', async () => {
  const s = await session();
  const bad = await fetch(base + '/api/transcribe', { method: 'POST', headers: { ...s.h, 'Content-Type': 'text/plain' }, body: 'x' });
  assert.equal(bad.status, 415);
  const unauth = await fetch(base + '/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.alloc(500) });
  assert.equal(unauth.status, 401);
  const tiny = await fetch(base + '/api/transcribe', { method: 'POST', headers: { ...s.h, 'Content-Type': 'audio/wav' }, body: Buffer.alloc(10) });
  assert.equal(tiny.status, 400);
});

test('factcheck and course return structured data', async () => {
  mode = 'repair'; calls = [];
  const s = await session();
  await send(s, 'Tell me about Paris');
  const saved = await (await fetch(`${base}/api/chats/${s.chat.id}`, { headers: s.h })).json();
  const mid = saved.messages.at(-1).id;
  const fcGemma = gemma.stream;
  gemma.stream = () => (async function* () { yield '```json\n{"claims":[{"claim":"X","verdict":"wrong","note":"n"},{"claim":"Y","verdict":"bogus"}]}\n```'; })();
  const fc = await (await fetch(`${base}/api/chats/${s.chat.id}/messages/${mid}/factcheck`, { method: 'POST', headers: s.h })).json();
  assert.equal(fc.claims[0].verdict, 'wrong');
  assert.equal(fc.claims[1].verdict, 'doubtful');
  gemma.stream = () => (async function* () { yield '# Course\n\nAnalogy: a house.'; })();
  const cr = await fetch(`${base}/api/chats/${s.chat.id}/course`, { method: 'POST', headers: s.h, body: JSON.stringify({ level: 'Secondary school' }) });
  assert.equal(cr.status, 201);
  const course = (await cr.json()).course;
  assert.equal((await fetch(`${base}/api/courses/${course.id}`, { headers: s.h })).status, 200);
  const other = await session();
  assert.equal((await fetch(`${base}/api/courses/${course.id}`, { headers: other.h })).status, 404);
  gemma.stream = fcGemma;
});

test('verify page carries escaped Open Graph tags for a real certificate only', async () => {
  const s = await session();
  db.prepare("INSERT INTO certificates (id, user_id, quiz_id, name, topic, score, total, issued_at) VALUES ('SP-AAAAA-BBBBB', 1, 'q-og', ?, ?, 7, 8, 1)").run('Ada <b>', 'Web "dev"');
  const html = await (await fetch(base + '/verify/SP-AAAAA-BBBBB')).text();
  assert.match(html, /og:title/);
  assert.ok(!html.includes('<b>'));
  assert.match(html, /&lt;b&gt;/);
  const none = await (await fetch(base + '/verify/SP-ZZZZZ-ZZZZZ')).text();
  assert.ok(!none.includes('og:title'));
});
