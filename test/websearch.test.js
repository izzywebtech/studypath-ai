'use strict';
const { test, beforeEach, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const ws = require('../server/websearch');
const { createApp } = require('../server/index');
const { openDb } = require('../server/db');
const { loadConfig } = require('../server/config');
const { buildContents, collect } = require('../server/gemma');

const cfg = (o = {}) => ({ tavilyKey: 't', braveKey: 'b', searchProviders: ['tavily', 'brave'], searchCacheMs: 600000, ...o });
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
beforeEach(() => ws._reset());

test('toQuery strips "search the web for" phrasing', () => {
  assert.equal(ws.toQuery('Search the web for Izzy web tech'), 'Izzy web tech');
  assert.equal(ws.toQuery('can you look up the capital of Ghana'), 'the capital of Ghana');
  assert.equal(ws.toQuery('what is a closure in JavaScript?'), 'what is a closure in JavaScript?');
});

test('Tavily answers first; results are https-only, deduped and shaped for the app', async () => {
  const urls = [];
  const fetchImpl = async (u) => {
    urls.push(u);
    return json(200, { results: [{ title: 'A', url: 'https://a.com/x', content: 'alpha' }, { title: 'dup', url: 'https://a.com/x', content: 'dup' }, { title: 'http', url: 'http://bad.com', content: 'no' }] });
  };
  const r = await ws.search('closures', { config: cfg(), fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'tavily');
  assert.equal(r.results.length, 1);
  const { sources, notes } = ws.toSourcesAndNotes(r.results);
  assert.deepEqual(sources[0], { kind: 'web', title: 'A', meta: 'a.com', url: 'https://a.com/x' });
  assert.match(notes, /^\[1\] A \(a\.com\): alpha/);
  assert.ok(urls[0].includes('tavily'));
});

test('when Tavily is out of credits, Brave answers and Tavily is skipped next time', async () => {
  const hits = [];
  const fetchImpl = async (u) => {
    hits.push(u.includes('tavily') ? 'tavily' : 'brave');
    if (u.includes('tavily')) return json(432, {});
    return json(200, { web: { results: [{ title: '<b>B</b> page', url: 'https://b.org/p', description: 'about &amp; more' }] } });
  };
  const r = await ws.search('first query', { config: cfg(), fetchImpl });
  assert.equal(r.provider, 'brave');
  assert.equal(r.results[0].title, 'B page');
  assert.equal(r.results[0].snippet, 'about & more');
  hits.length = 0;
  await ws.search('second query', { config: cfg(), fetchImpl });
  assert.deepEqual(hits, ['brave']);
});

test('not configured or every provider failing returns ok:false; empty results are ok:true', async () => {
  assert.equal((await ws.search('x', { config: cfg({ tavilyKey: '', braveKey: '' }), fetchImpl: async () => json(200, {}) })).ok, false);
  const down = async () => json(500, {});
  assert.equal((await ws.search('q1', { config: cfg(), fetchImpl: down })).ok, false);
  ws._reset();
  const empty = await ws.search('q2', { config: cfg(), fetchImpl: async () => json(200, { results: [] }) });
  assert.equal(empty.ok, true);
  assert.equal(empty.results.length, 0);
});

test('repeat queries are served from the cache', async () => {
  let n = 0;
  const fetchImpl = async () => { n++; return json(200, { results: [{ title: 'T', url: 'https://t.com', content: 'c' }] }); };
  await ws.search('same thing', { config: cfg(), fetchImpl });
  const again = await ws.search('same thing', { config: cfg(), fetchImpl });
  assert.equal(n, 1);
  assert.equal(again.cached, true);
});

// ---- through the real app ----
let calls = [];
let googleResearch = 0;
const gemma = {
  buildContents,
  collect,
  research: async () => { googleResearch++; return { text: '- g', sources: [{ kind: 'web', title: 'g', meta: 'Google Search', url: 'https://g.com' }], queries: ['q'], suggestHtml: '' }; },
  stream(o) { calls.push(o); return (async function* () { yield 'Reply'; })(); }
};
let behaviour;
const fakeSearch = { configured: () => true, toSourcesAndNotes: ws.toSourcesAndNotes, search: async () => behaviour() };
let server, base;
before(async () => {
  const config = { ...loadConfig({}), publicDir: path.join(__dirname, '..', 'public'), mock: false, apiKey: 'x', grounding: false, tavilyKey: 't' };
  server = http.createServer(createApp({ db: openDb(':memory:'), config, gemma, websearch: fakeSearch }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function ask(content) {
  const r = await fetch(base + '/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ada', email: `a${Math.random()}@x.co`, password: 'password123' }) });
  const h = { 'Content-Type': 'application/json', Cookie: r.headers.get('set-cookie').split(';')[0] };
  const chat = (await (await fetch(base + '/api/chats', { method: 'POST', headers: h })).json()).chat;
  const res = await fetch(`${base}/api/chats/${chat.id}/messages`, { method: 'POST', headers: h, body: JSON.stringify({ content }) });
  const text = await res.text();
  return text.split('\n\n').filter(Boolean).map((b) => ({ ev: /event: (.+)/.exec(b)[1], data: JSON.parse(/data: (.+)/s.exec(b)[1]) }));
}
const sys = () => JSON.stringify(calls.filter((c) => c.kind === 'chat').at(-1).contents);

test('app uses the search API, shows its sources, and does not spend Google quota', async () => {
  calls = []; googleResearch = 0;
  behaviour = () => ({ ok: true, provider: 'tavily', results: [{ title: 'Izzy Web Tech', url: 'https://izzywebtech.com', snippet: 'Portfolio of Israel Odeh', host: 'izzywebtech.com' }] });
  const ev = await ask('Search the web for Izzy web tech');
  assert.equal(googleResearch, 0);
  assert.equal(ev.find((e) => e.ev === 'sources').data.sources[0].url, 'https://izzywebtech.com');
  assert.match(sys(), /Portfolio of Israel Odeh/);
  assert.match(sys(), /Never say you cannot browse/);
});

test('empty search tells the model to say nothing was found, not "I cannot browse"', async () => {
  calls = []; googleResearch = 0;
  behaviour = () => ({ ok: true, provider: 'tavily', results: [] });
  await ask('Search the web for zxqv nonsense term');
  assert.equal(googleResearch, 0);
  assert.match(sys(), /found nothing relevant/);
});

test('if every search provider fails, Google research is the fallback', async () => {
  calls = []; googleResearch = 0;
  behaviour = () => ({ ok: false, provider: null, results: [] });
  const ev = await ask('Search the web for the latest Node.js release');
  assert.equal(googleResearch, 1);
  assert.equal(ev.find((e) => e.ev === 'sources').data.sources[0].url, 'https://g.com');
});

test('health endpoint is minimal unless a token is configured', async () => {
  const j = await (await fetch(base + '/api/health')).json();
  assert.deepEqual(j, { ok: true });
});
