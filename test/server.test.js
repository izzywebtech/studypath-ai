'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');

const { createApp } = require('../server/index');
const { openDb } = require('../server/db');
const { loadConfig } = require('../server/config');
const { buildContents } = require('../server/gemma');
const { parseQuiz, extractJson, gradeQuiz, shuffleQuestion } = require('../server/quiz');

let server, base, db;
let lastContents = null;

const fakeQuiz = JSON.stringify({
  questions: Array.from({ length: 8 }, (_, i) => ({
    q: `Question ${i}?`,
    options: [`a${i}`, `b${i}`, `c${i}`, `d${i}`],
    answer: 1,
    explanation: 'because'
  }))
});

// Stub Gemma: records what it was sent, streams a fixed reply, or returns a quiz.
const fakeGemma = {
  buildContents,
  collect: require('../server/gemma').collect,
  stream({ contents, kind }) {
    lastContents = contents;
    return (async function* () {
      if (kind === 'quiz') yield fakeQuiz;
      else {
        yield 'Hello ';
        yield 'student';
      }
    })();
  }
};
const fakeGrounding = async () => [{ kind: 'book', title: 'Real Book', meta: 'A. Author, 2020', url: 'https://openlibrary.org/works/OL1W' }];

before(async () => {
  db = openDb(':memory:');
  const config = { ...loadConfig({}), publicDir: path.join(__dirname, '..', 'public'), mock: false, apiKey: 'x', grounding: true };
  server = http.createServer(createApp({ db, config, gemma: fakeGemma, grounding: fakeGrounding }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

class Client {
  constructor() {
    this.cookie = '';
  }
  async req(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return res;
  }
  async json(method, url, body, headers) {
    const res = await this.req(method, url, body, headers);
    return { status: res.status, data: await res.json().catch(() => null), res };
  }
  async sse(url, body) {
    const res = await this.req('POST', url, body);
    const text = await res.text();
    const events = [];
    for (const block of text.split('\n\n')) {
      const ev = /event: (.+)/.exec(block)?.[1];
      const data = /data: (.+)/.exec(block)?.[1];
      if (ev) events.push({ ev, data: JSON.parse(data) });
    }
    return { status: res.status, events };
  }
}

const signup = (c, n = 'Ada', e = 'ada@example.com') => c.json('POST', '/api/signup', { name: n, email: e, password: 'password123', level: '300 Level' });

test('unauthenticated access is rejected', async () => {
  const c = new Client();
  assert.equal((await c.json('GET', '/api/chats')).status, 401);
  assert.equal((await c.json('GET', '/api/me')).data.user, null);
});

test('signup validation + login + logout flow', async () => {
  const c = new Client();
  assert.equal((await c.json('POST', '/api/signup', { name: 'A', email: 'bad', password: 'password123' })).status, 400);
  assert.equal((await c.json('POST', '/api/signup', { name: 'A', email: 'a@b.co', password: 'short' })).status, 400);
  const ok = await signup(c);
  assert.equal(ok.status, 201);
  assert.match(ok.res.headers.get('set-cookie'), /HttpOnly/);
  assert.match(ok.res.headers.get('set-cookie'), /SameSite=Lax/);
  assert.equal((await signup(new Client())).status, 409);
  assert.equal((await c.json('GET', '/api/me')).data.user.level, '300 Level');
  await c.json('POST', '/api/logout');
  assert.equal((await c.json('GET', '/api/chats')).status, 401);

  const bad = await new Client().json('POST', '/api/login', { email: 'ada@example.com', password: 'wrongpass1' });
  assert.equal(bad.status, 401);
  const good = new Client();
  assert.equal((await good.json('POST', '/api/login', { email: 'ADA@example.com', password: 'password123' })).status, 200);
  assert.equal((await good.json('GET', '/api/chats')).status, 200);
});

test('passwords are stored hashed, sessions stored hashed', async () => {
  const row = db.prepare('SELECT pass_hash FROM users WHERE email = ?').get('ada@example.com');
  assert.match(row.pass_hash, /^scrypt\$/);
  assert.ok(!row.pass_hash.includes('password123'));
  const s = db.prepare('SELECT token_hash FROM sessions').get();
  assert.equal(s.token_hash.length, 64);
});

test('chat streams, saves history, grounds first message, injects profile', async () => {
  const c = new Client();
  await signup(c, 'Bola', 'bola@example.com');
  const { data } = await c.json('POST', '/api/chats');
  const id = data.chat.id;

  const r = await c.sse(`/api/chats/${id}/messages`, { content: 'Roadmap for Web Development' });
  assert.equal(r.status, 200);
  const names = r.events.map((e) => e.ev).filter((n) => n !== 'status');
  assert.deepEqual(names.slice(0, 2), ['start', 'sources']);
  assert.equal(r.events.filter((e) => e.ev === 'token').map((e) => e.data.t).join(''), 'Hello student');
  assert.equal(names.at(-1), 'done');

  const sys = lastContents[0].parts[0].text;
  assert.match(sys, /Name: Bola/);
  assert.match(sys, /300 Level/);
  assert.match(sys, /Real Book/);

  const got = await c.json('GET', `/api/chats/${id}`);
  assert.equal(got.data.messages.length, 2);
  assert.equal(got.data.messages[1].content, 'Hello student');
  assert.equal(got.data.messages[1].sources[0].title, 'Real Book');
  assert.equal(got.data.chat.title, 'Roadmap for Web Development');

  const list = await c.json('GET', '/api/chats');
  assert.equal(list.data.chats.length, 1);

  // follow-up: no grounding unless asked
  const r2 = await c.sse(`/api/chats/${id}/messages`, { content: 'thanks' });
  assert.ok(!r2.events.some((e) => e.ev === 'sources'));
  const r3 = await c.sse(`/api/chats/${id}/messages`, { content: 'more resources please', ground: true });
  assert.ok(r3.events.some((e) => e.ev === 'sources'));
});

test('chats are private to their owner', async () => {
  const a = new Client();
  const b = new Client();
  await signup(a, 'Chi', 'chi@example.com');
  await signup(b, 'Dayo', 'dayo@example.com');
  const { data } = await a.json('POST', '/api/chats');
  await a.sse(`/api/chats/${data.chat.id}/messages`, { content: 'secret topic' });
  assert.equal((await b.json('GET', `/api/chats/${data.chat.id}`)).status, 404);
  assert.equal((await b.json('DELETE', `/api/chats/${data.chat.id}`)).status, 404);
  assert.equal((await b.sse(`/api/chats/${data.chat.id}/messages`, { content: 'hi' })).status, 404);
  assert.equal((await b.json('GET', '/api/chats')).data.chats.length, 0);
});

test('quiz -> grading -> verifiable certificate; fail issues nothing; no resubmit', async () => {
  const c = new Client();
  await signup(c, 'Efe Obi', 'efe@example.com');
  const { data } = await c.json('POST', '/api/chats');
  const id = data.chat.id;

  // cannot quiz before learning anything
  assert.equal((await c.json('POST', `/api/chats/${id}/quiz`)).status, 400);
  await c.sse(`/api/chats/${id}/messages`, { content: 'Teach me databases' });

  const q = (await c.json('POST', `/api/chats/${id}/quiz`)).data.quiz;
  assert.equal(q.questions.length, 8);
  assert.ok(!('answer' in q.questions[0]), 'answers must not be sent to the client');

  // find the real answers server-side to simulate perfect and failing attempts
  const stored = JSON.parse(db.prepare('SELECT questions FROM quizzes WHERE id = ?').get(q.id).questions);
  const wrong = stored.map((s) => (s.answer + 1) % 4);
  const fail = await c.json('POST', `/api/quizzes/${q.id}/submit`, { answers: wrong });
  assert.equal(fail.data.passed, false);
  assert.equal(fail.data.certificate, null);
  assert.equal((await c.json('POST', `/api/quizzes/${q.id}/submit`, { answers: wrong })).status, 409);

  const q2 = (await c.json('POST', `/api/chats/${id}/quiz`)).data.quiz;
  const stored2 = JSON.parse(db.prepare('SELECT questions FROM quizzes WHERE id = ?').get(q2.id).questions);
  assert.equal((await c.json('POST', `/api/quizzes/${q2.id}/submit`, { answers: [0, 1] })).status, 400);
  const pass = await c.json('POST', `/api/quizzes/${q2.id}/submit`, { answers: stored2.map((s) => s.answer) });
  assert.equal(pass.data.passed, true);
  assert.equal(pass.data.score, 8);
  const certId = pass.data.certificate.id;
  assert.match(certId, /^SP-[A-Z0-9]{5}-[A-Z0-9]{5}$/);

  // public verification (no cookie) exposes only what a certificate shows
  const pub = await new Client().json('GET', `/api/verify/${certId.toLowerCase()}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.certificate.name, 'Efe Obi');
  assert.equal(pub.data.certificate.percent, 100);
  assert.deepEqual(Object.keys(pub.data.certificate).sort(), ['id', 'issued_at', 'name', 'percent', 'score', 'topic', 'total']);
  assert.equal((await new Client().json('GET', '/api/verify/SP-AAAAA-BBBBB')).status, 404);

  // owner can revoke
  assert.equal((await c.json('GET', '/api/certificates')).data.certificates.length, 1);
  assert.equal((await new Client().json('DELETE', `/api/certificates/${certId}`)).status, 401);
  assert.equal((await c.json('DELETE', `/api/certificates/${certId}`)).status, 200);
  assert.equal((await new Client().json('GET', `/api/verify/${certId}`)).status, 404);
});

test('cross-origin writes are blocked, bad JSON rejected', async () => {
  const c = new Client();
  const r = await c.json('POST', '/api/login', { email: 'a@b.co', password: 'x' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  const raw = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' });
  assert.equal(raw.status, 400);
  const wrongType = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
  assert.equal(wrongType.status, 415);
});

test('static serving: shell, verify route, traversal blocked, security headers', async () => {
  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);
  const v = await fetch(base + '/verify/SP-AAAAA-BBBBB');
  assert.equal(v.status, 200);
  assert.match(v.headers.get('content-type'), /html/);
  const trav = await fetch(base + '/%2e%2e/server/index.js');
  assert.ok([403, 404].includes(trav.status));
  const trav2 = await fetch(base + '/..%2fpackage.json');
  assert.ok([403, 404].includes(trav2.status));
});

test('account deletion removes all user data', async () => {
  const c = new Client();
  await signup(c, 'Temp', 'temp@example.com');
  const { data } = await c.json('POST', '/api/chats');
  await c.sse(`/api/chats/${data.chat.id}/messages`, { content: 'hello' });
  assert.equal((await c.json('DELETE', '/api/me')).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM chats WHERE id = ?').get(data.chat.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM users WHERE email = ?').get('temp@example.com').n, 0);
});

// ---------- unit tests ----------

test('buildContents merges consecutive roles, prepends system, starts with user', () => {
  const c = buildContents('SYS', [
    { role: 'user', content: 'a' },
    { role: 'user', content: 'b' },
    { role: 'assistant', content: 'c' },
    { role: 'user', content: 'd' }
  ]);
  assert.deepEqual(c.map((x) => x.role), ['user', 'model', 'user']);
  assert.match(c[0].parts[0].text, /^SYS/);
  assert.match(c[0].parts[0].text, /a\n\nb$/);
  const c2 = buildContents('SYS', [{ role: 'assistant', content: 'x' }]);
  assert.equal(c2[0].role, 'user');
});

test('quiz parsing tolerates fences/prose and drops invalid questions', () => {
  const messy = 'Sure!\n```json\n' + JSON.stringify({ questions: [
    { q: 'ok?', options: ['a', 'b', 'c', 'd'], answer: 2, explanation: 'e' },
    { q: 'dup options', options: ['a', 'a', 'c', 'd'], answer: 0 },
    { q: 'bad answer', options: ['a', 'b', 'c', 'd'], answer: 9 },
    { q: 'three', options: ['a', 'b', 'c'], answer: 0 }
  ] }) + '\n```\nHope that helps {not json}';
  const qs = parseQuiz(messy);
  assert.equal(qs.length, 1);
  assert.equal(qs[0].answer, 2);
  assert.equal(extractJson('no json here'), null);
  assert.equal(extractJson('{"a": "brace } in string"}').a, 'brace } in string');
});

test('shuffleQuestion keeps the correct answer pointing at the same option', () => {
  for (let i = 0; i < 50; i++) {
    const q = { q: 'x', options: ['w', 'x', 'y', 'z'], answer: 2, explanation: '' };
    const s = shuffleQuestion(q);
    assert.equal(s.options[s.answer], 'y');
    assert.deepEqual([...s.options].sort(), ['w', 'x', 'y', 'z']);
  }
});

test('gradeQuiz applies pass threshold', () => {
  const qs = Array.from({ length: 10 }, () => ({ answer: 0, explanation: '' }));
  assert.equal(gradeQuiz(qs, Array(10).fill(0).map((a, i) => (i < 7 ? 0 : 1)), 70).passed, true);
  assert.equal(gradeQuiz(qs, Array(10).fill(0).map((a, i) => (i < 6 ? 0 : 1)), 70).passed, false);
});

test('login is rate limited per account, not per network', async () => {
  const victim = new Client();
  await signup(victim, 'Vic', 'vic@example.com');
  const attacker = new Client();
  let last;
  for (let i = 0; i < 9; i++) last = await attacker.json('POST', '/api/login', { email: 'vic@example.com', password: 'wrong-password' });
  assert.equal(last.status, 429);
  // a different account on the same IP is unaffected
  assert.equal((await new Client().json('POST', '/api/login', { email: 'ada@example.com', password: 'password123' })).status, 200);
});

test('long first messages get word-boundary titles; certificate topic is editable', async () => {
  const c = new Client();
  await signup(c, 'Gold Ade', 'gold@example.com');
  const { data } = await c.json('POST', '/api/chats');
  const id = data.chat.id;
  await c.sse(`/api/chats/${id}/messages`, { content: 'I am a beginner and I would really like a learning roadmap for Web Development please' });
  const title = (await c.json('GET', `/api/chats/${id}`)).data.chat.title;
  assert.match(title, /…$/);
  assert.ok(title.length <= 62);
  assert.ok(!/Developm…$/.test(title), 'must not cut mid-word');
  await c.json('PATCH', `/api/chats/${id}`, { title: 'Web Development' });
  const q = (await c.json('POST', `/api/chats/${id}/quiz`)).data.quiz;
  assert.equal(q.topic, 'Web Development');
  const stored = JSON.parse(db.prepare('SELECT questions FROM quizzes WHERE id = ?').get(q.id).questions);
  const r = await c.json('POST', `/api/quizzes/${q.id}/submit`, { answers: stored.map((s) => s.answer), topic: 'Intro to Web Dev' });
  const cert = (await new Client().json('GET', `/api/verify/${r.data.certificate.id}`)).data.certificate;
  assert.equal(cert.topic, 'Intro to Web Dev');
});

test('gemma client falls back to non-streaming on 5xx, but not on 4xx', async () => {
  const { streamGemma } = require('../server/gemma');
  const realFetch = globalThis.fetch;
  const calls = [];
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  try {
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes(':streamGenerateContent')) return json(500, { error: { code: 500, status: 'INTERNAL' } });
      return json(200, { candidates: [{ content: { parts: [{ text: 'internal thought', thought: true }, { text: 'Fallback answer' }] } }] });
    };
    let out = '';
    for await (const t of streamGemma({ apiKey: 'k', model: 'm', contents: [] })) out += t;
    assert.equal(out, 'Fallback answer');
    assert.equal(calls.length, 2);
    assert.match(calls[1], /:generateContent\?key=k/);

    calls.length = 0;
    globalThis.fetch = async (url) => { calls.push(String(url)); return json(403, { error: { code: 403 } }); };
    await assert.rejects(async () => { for await (const _ of streamGemma({ apiKey: 'bad', model: 'm', contents: [] })); }, (e) => e.status === 403);
    assert.equal(calls.length, 1, 'client errors must not trigger a retry');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('gemma client sends minimal thinking, and drops it if the API rejects it', async () => {
  const { streamGemma } = require('../server/gemma');
  const realFetch = globalThis.fetch;
  const bodies = [];
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const sse = (text) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`, { status: 200 });
  try {
    globalThis.fetch = async (url, init) => {
      bodies.push(JSON.parse(init.body));
      return bodies.at(-1).generationConfig.thinkingConfig ? json(400, { error: { message: 'Unknown name "thinkingConfig"' } }) : sse('fast answer');
    };
    let out = '';
    for await (const t of streamGemma({ apiKey: 'k', model: 'm', contents: [], thinking: 'minimal' })) out += t;
    assert.equal(out, 'fast answer');
    assert.equal(bodies[0].generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL');
    assert.equal(bodies[1].generationConfig.thinkingConfig, undefined);

    // once rejected, later calls don't send it again
    bodies.length = 0;
    for await (const _ of streamGemma({ apiKey: 'k', model: 'm', contents: [], thinking: 'minimal' }));
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].generationConfig.thinkingConfig, undefined);
  } finally {
    globalThis.fetch = realFetch;
  }
});
