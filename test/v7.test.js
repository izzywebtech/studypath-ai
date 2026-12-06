'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { createApp } = require('../server/index');
const { openDb } = require('../server/db');
const { loadConfig } = require('../server/config');
const { buildContents, collect } = require('../server/gemma');
const quality = require('../server/quality');
const { detectIntent, buildSystemPrompt, TRUSTED_PLATFORMS } = require('../server/prompt');

let replyText = 'Promises are placeholders for a future value [1]. See https://made.up/page and [docs](https://made.up/docs) and https://developer.mozilla.org/\n<next>Give me practice questions on promises</next>\n<next>course: JavaScript promises</next>';
let titleCalls = 0;
const gemma = {
  buildContents,
  collect,
  research: async () => ({ text: '', sources: [], queries: [], suggestHtml: '' }),
  stream(opts) {
    return (async function* () {
      if (opts.kind === 'title') { titleCalls++; yield '"Understanding JavaScript Promises."'; return; }
      yield opts.kind === 'profile' ? '- Likes examples' : replyText;
    })();
  }
};
let server, base, db;
before(async () => {
  db = openDb(':memory:');
  const config = { ...loadConfig({}), publicDir: path.join(__dirname, '..', 'public'), mock: false, apiKey: 'x', grounding: false };
  server = http.createServer(createApp({ db, config, gemma }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function session() {
  const r = await fetch(base + '/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ada', email: `a${Math.random()}@x.co`, password: 'password123' }) });
  const h = { 'Content-Type': 'application/json', Cookie: r.headers.get('set-cookie').split(';')[0] };
  const chat = (await (await fetch(base + '/api/chats', { method: 'POST', headers: h })).json()).chat;
  return { h, chat };
}
async function post(s, content) {
  const res = await fetch(`${base}/api/chats/${s.chat.id}/messages`, { method: 'POST', headers: s.h, body: JSON.stringify({ content }) });
  const text = await res.text();
  return text.split('\n\n').filter(Boolean).map((b) => ({ ev: /event: (.+)/.exec(b)[1], data: JSON.parse(/data: (.+)/s.exec(b)[1]) }));
}
const getChat = async (s) => (await fetch(`${base}/api/chats/${s.chat.id}`, { headers: s.h })).json();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('quality: follow-up tags are extracted and hidden, even when cut off', () => {
  const a = quality.extractNext('Hello\n<next>Do a quiz</next>\n<next>Another</next>\n<next>Third</next>');
  assert.equal(a.text, 'Hello');
  assert.deepEqual(a.nexts, ['Do a quiz', 'Another']);
  assert.equal(quality.extractNext('Hello <next>cut off').text, 'Hello');
});

test('quality: invented citation numbers are removed, real ones kept, code untouched', () => {
  const r = quality.cleanCitations('A fact [1]. Another [3]. Code `arr[5]` and\n```js\nx[9]\n```', 2);
  assert.match(r.text, /A fact \[1\]\./);
  assert.doesNotMatch(r.text, /\[3\]/);
  assert.match(r.text, /arr\[5\]/);
  assert.match(r.text, /x\[9\]/);
  assert.equal(r.removed, 1);
});

test('quality: only source, trusted and pasted links survive', () => {
  const opts = { sources: [{ url: 'https://example.org/real' }], userText: 'see https://mine.dev/x', trusted: TRUSTED_PLATFORMS.map((p) => p[1]), own: ['https://izzywebtech.com'] };
  const r = quality.checkLinks('[ok](https://example.org/real) [bad](https://invented.io/a/b) https://mine.dev/x https://developer.mozilla.org/ https://developer.mozilla.org/en-US/docs/Made/Up https://izzywebtech.com/israel `https://code.example/in-code`', opts);
  assert.match(r.text, /\[ok\]\(https:\/\/example.org\/real\)/);
  assert.doesNotMatch(r.text, /invented\.io/);
  assert.match(r.text, /bad/);
  assert.match(r.text, /https:\/\/mine.dev\/x/);
  assert.match(r.text, /\(https:\/\/developer.mozilla.org\/\)|https:\/\/developer.mozilla.org\/ /);
  assert.doesNotMatch(r.text, /Made\/Up/);
  assert.match(r.text, /izzywebtech.com\/israel/);
  assert.match(r.text, /code\.example\/in-code/);
  assert.equal(r.removed, 2);
});

test('quality: titles are cleaned', () => {
  assert.equal(quality.cleanTitle('"Understanding JavaScript Promises."'), 'Understanding JavaScript Promises');
  assert.equal(quality.cleanTitle('Title: **Python loops**\nextra'), 'Python loops');
  assert.equal(quality.cleanTitle(''), '');
});

test('intent: personal messages are not lessons and never trigger a search or course offer', () => {
  assert.equal(detectIntent("I'm so stressed and my family is struggling"), 'personal');
  assert.equal(detectIntent('Explain promises to me, I feel lost'), 'learn');
  assert.equal(detectIntent('Find me free python courses'), 'research');
  assert.equal(detectIntent('why is this not working', { hasCode: true }), 'debug');
  assert.equal(detectIntent('hi'), 'quick');
  const user = { name: 'Ada', level: 'Self-learner', experience: 'x', language: 'English' };
  const p = buildSystemPrompt({ user, sources: [], searchState: 'skipped', intent: 'personal' });
  assert.match(p, /PERSONAL CONVERSATION/);
  assert.doesNotMatch(p, /FOLLOW-UP BUTTONS/);
  assert.doesNotMatch(p, /DEEP-DIVE TEACHING/);
  const l = buildSystemPrompt({ user, sources: [], searchState: 'skipped', intent: 'learn' });
  assert.match(l, /FOLLOW-UP BUTTONS/);
  assert.match(l, /DEEP-DIVE TEACHING/);
  assert.match(l, /three kinds/);
});

test('chat: answer is cleaned, follow-ups saved, and a title is written after two replies', async () => {
  const s = await session();
  const first = await post(s, 'Explain promises in JavaScript');
  const rep = first.find((e) => e.ev === 'replace');
  assert.ok(rep, 'the cleaned answer replaces the streamed one');
  assert.doesNotMatch(rep.data.content, /<next>|made\.up|\[1\]/);
  assert.match(rep.data.content, /link I could not verify/);
  assert.deepEqual(first.find((e) => e.ev === 'next').data.options, ['Give me practice questions on promises', 'course: JavaScript promises']);
  const saved = await getChat(s);
  assert.equal(saved.chat.title, 'Explain promises in JavaScript'); // temporary title until there is more context
  assert.deepEqual(saved.messages[1].nexts.length, 2);
  assert.equal(titleCalls, 0);
  await post(s, 'And what about async await?');
  await wait(150);
  assert.equal(titleCalls, 1);
  assert.equal((await getChat(s)).chat.title, 'Understanding JavaScript Promises');
  await post(s, 'One more question about errors');
  await wait(100);
  assert.equal(titleCalls, 1, 'the title is generated once');
});

test('chat: a title the learner typed is never overwritten', async () => {
  const s = await session();
  await post(s, 'Explain loops');
  const r = await fetch(`${base}/api/chats/${s.chat.id}`, { method: 'PATCH', headers: s.h, body: JSON.stringify({ title: 'My own title' }) });
  assert.equal(r.status, 200);
  const before = titleCalls;
  await post(s, 'More about loops');
  await wait(150);
  assert.equal(titleCalls, before);
  assert.equal((await getChat(s)).chat.title, 'My own title');
});

test('chat: a personal message is answered without a web search', async () => {
  const s = await session();
  let searched = 0;
  const orig = gemma.research;
  gemma.research = async (...a) => { searched++; return orig(...a); };
  await post(s, "I'm feeling really overwhelmed and tired today");
  gemma.research = orig;
  assert.equal(searched, 0);
});
