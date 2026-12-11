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
  const realStream = gemma.stream;
  try {
    gemma.stream = () => (async function* () { yield '```json\n{"claims":[{"claim":"X","verdict":"wrong","note":"n"},{"claim":"Y","verdict":"bogus"}]}\n```'; })();
    const fc = await (await fetch(`${base}/api/chats/${s.chat.id}/messages/${mid}/factcheck`, { method: 'POST', headers: s.h })).json();
    assert.equal(fc.claims[0].verdict, 'wrong');
    assert.equal(fc.claims[1].verdict, 'doubtful');
    assert.equal(fc.checkedAgainstWeb, false);

    // course: outline JSON first, then one call per module; runs in the background and is polled
    let n = 0;
    gemma.stream = () => (async function* () {
      n++;
      if (n === 1) yield JSON.stringify({ title: 'Paris 101', summary: 'S.', modules: [{ title: 'A', goal: 'g', hours: '2-3 hours' }, { title: 'B', goal: 'g', hours: '3-4 hours' }, { title: 'C', goal: 'g', hours: '1-2 hours' }] });
      else yield `## Module ${n - 1}: x\n\nAnalogy: a house.`;
    })();
    const cr = await fetch(`${base}/api/chats/${s.chat.id}/course`, { method: 'POST', headers: s.h, body: JSON.stringify({ level: 'Secondary school' }) });
    assert.equal(cr.status, 202);
    const { course } = await cr.json();
    let got;
    for (let i = 0; i < 50; i++) {
      got = (await (await fetch(`${base}/api/courses/${course.id}`, { headers: s.h })).json()).course;
      if (got.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(got.status, 'done');
    assert.match(got.content, /Roadmap and realistic time/);
    assert.match(got.content, /## Module 1:/);
    assert.match(got.content, /## Module 3:/);
    assert.equal(got.progress.done, 3);
    const uid = (await (await fetch(base + '/api/me', { headers: s.h })).json()).user.id;
    db.prepare("INSERT INTO courses (id, user_id, title, level, content, status, created_at) VALUES ('busy1', ?, 't', 'l', '', 'running', 1)").run(uid);
    assert.equal((await fetch(`${base}/api/chats/${s.chat.id}/course`, { method: 'POST', headers: s.h, body: '{}' })).status, 409); // one at a time
    const other = await session();
    assert.equal((await fetch(`${base}/api/courses/${course.id}`, { headers: other.h })).status, 404);
  } finally {
    gemma.stream = realStream;
  }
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

test('transcribe falls back to a discovered model when the configured one is missing', async () => {
  process.env.TRANSCRIBE_RETRY_MS = '1';
  const g = require('../server/gemma');
  const realFetch = global.fetch;
  const seen = [];
  global.fetch = async (url, opts = {}) => {
    seen.push(String(url).replace(/^.*\/models/, ''));
    const ok = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => '' });
    if (String(url).includes(':generateContent')) {
      if (String(url).includes('/old-model:')) return { ok: false, status: 404, text: async () => 'not found', json: async () => ({}) };
      return ok({ candidates: [{ content: { parts: [{ text: 'hello world' }] } }] });
    }
    return ok({ models: [{ name: 'models/gemini-9-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-9-flash-image', supportedGenerationMethods: ['generateContent'] }] });
  };
  try {
    const text = await g.transcribe({ config: { apiKey: 'k', transcribeModel: 'old-model', mock: false }, audioBase64: 'AAAA', mimeType: 'audio/wav' });
    assert.equal(text, 'hello world');
    assert.ok(seen.some((u) => u.includes('/gemini-9-flash:generateContent')));
    assert.ok(!seen.some((u) => u.includes('image:generateContent')));
  } finally {
    global.fetch = realFetch;
  }
});

test('web research feeds notes and cited sources into the answer, and respects caps', async () => {
  mode = 'repair';
  const realResearch = gemma.research;
  let researchCalls = 0;
  gemma.research = async ({ prompt }) => {
    researchCalls++;
    return { text: '- The mitochondrion makes ATP.', sources: [{ kind: 'web', title: 'britannica.com', meta: 'Google Search', url: 'https://example.com/a' }], queries: ['mitochondria', 'atp'], suggestHtml: '<div class="x">Search Google</div>' };
  };
  try {
    calls = [];
    const s = await session();
    const ev = await send(s, 'Find me the latest research on what the mitochondrion does in a cell');
    assert.ok(ev.some((e) => e.ev === 'status' && /Searching the web/.test(e.data.text)));
    const sys = JSON.stringify(calls[0]);
    assert.match(sys, /LIVE WEB RESEARCH NOTES/);
    assert.match(sys, /mitochondrion makes ATP/);
    assert.equal(ev.find((e) => e.ev === 'sources').data.sources[0].url, 'https://example.com/a');
    const saved = await (await fetch(`${base}/api/chats/${s.chat.id}`, { headers: s.h })).json();
    const m = saved.messages.at(-1);
    assert.equal(m.hasSuggest, true);
    const html = await fetch(`${base}/api/messages/${m.id}/suggestions`, { headers: s.h });
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(await html.text(), /Search Google/);
    const other = await session();
    assert.equal((await fetch(`${base}/api/messages/${m.id}/suggestions`, { headers: other.h })).status, 404);
    // code messages and greetings never trigger a search
    const before = researchCalls;
    await send(s, 'hey');
    await send(s, 'Fix this\n```js\nlet a = ;\n```');
    assert.equal(researchCalls, before);
  } finally {
    gemma.research = realResearch;
  }
});
