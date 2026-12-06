'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { createApp } = require('../server/index');
const { openDb } = require('../server/db');
const { loadConfig } = require('../server/config');
const { buildContents, collect } = require('../server/gemma');
const memory = require('../server/memory');
const images = require('../server/images');

let calls = [];
let researchCalls = 0;
let groundCalls = 0;
const gemma = {
  buildContents,
  collect,
  research: async () => {
    researchCalls++;
    return { text: '- fact', sources: [], queries: [], suggestHtml: '' };
  },
  stream(opts) {
    calls.push(opts);
    return (async function* () {
      yield opts.kind === 'profile' ? '- Likes worked examples\n- Studying biology' : 'Reply text';
    })();
  }
};
let server, base, db;
before(async () => {
  db = openDb(':memory:');
  const config = { ...loadConfig({}), publicDir: path.join(__dirname, '..', 'public'), mock: false, apiKey: 'x', grounding: true };
  server = http.createServer(createApp({ db, config, gemma, grounding: async () => { groundCalls++; return []; } }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function session() {
  const r = await fetch(base + '/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ada', email: `a${Math.random()}@x.co`, password: 'password123' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const h = { 'Content-Type': 'application/json', Cookie: cookie };
  const newChat = async () => (await (await fetch(base + '/api/chats', { method: 'POST', headers: h })).json()).chat;
  return { h, chat: await newChat(), newChat };
}
async function post(s, body, chat = s.chat) {
  const res = await fetch(`${base}/api/chats/${chat.id}/messages`, { method: 'POST', headers: s.h, body: JSON.stringify(body) });
  const text = await res.text();
  if (res.status !== 200) return { status: res.status, ev: [], json: JSON.parse(text) };
  return { status: 200, ev: text.split('\n\n').filter(Boolean).map((b) => ({ ev: /event: (.+)/.exec(b)[1], data: JSON.parse(/data: (.+)/s.exec(b)[1]) })) };
}
const sysOf = () => JSON.stringify(calls.filter((c) => c.kind === 'chat').at(-1).contents);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]).toString('base64');

test('starter tiles send a short message, ask what to learn, and skip web search and sources', async () => {
  calls = []; researchCalls = 0; groundCalls = 0;
  const s = await session();
  const r = await post(s, { content: 'Build me a learning path', starter: 'path' });
  assert.equal(r.status, 200);
  assert.match(sysOf(), /THIS MESSAGE/);
  assert.match(sysOf(), /absolutely anything/);
  assert.equal(researchCalls, 0);
  assert.equal(groundCalls, 0);
  assert.equal((await (await fetch(`${base}/api/chats/${s.chat.id}`, { headers: s.h })).json()).chat.title, 'New chat');
  await post(s, { content: 'I want to learn web development' });
  // after two replies the AI names the chat from the whole conversation (see v7.test.js)
  assert.equal((await (await fetch(`${base}/api/chats/${s.chat.id}`, { headers: s.h })).json()).chat.title.length > 0, true);
  const bogus = await post(s, { content: 'hello there my friend', starter: '<script>' });
  assert.doesNotMatch(sysOf(), /THIS MESSAGE/);
  assert.equal(bogus.status, 200);
});

test('pictures reach the model for one reply and are never stored', async () => {
  calls = []; researchCalls = 0;
  const s = await session();
  const r = await post(s, { content: 'What is in this diagram?', images: [{ data: 'data:image/jpeg;base64,' + JPEG }] });
  assert.equal(r.status, 200);
  const last = calls[0].contents.at(-1);
  assert.ok(last.parts.some((p) => p.inlineData && p.inlineData.mimeType === 'image/jpeg'));
  assert.equal(calls[0].hasImage, true);
  assert.equal(researchCalls, 0);
  assert.match(sysOf(), /PICTURES/);
  const saved = await (await fetch(`${base}/api/chats/${s.chat.id}`, { headers: s.h })).json();
  assert.match(saved.messages[0].content, /\n\n\[1 picture attached\]$/);
  assert.ok(!JSON.stringify(saved).includes(JPEG.slice(0, 20)));
  const row = db.prepare('SELECT content FROM messages WHERE role = ? ORDER BY id DESC LIMIT 1').get('user');
  assert.ok(!row.content.includes(JPEG));
  // picture only, no text
  const only = await post(s, { images: [{ data: JPEG }] });
  assert.equal(only.status, 200);
});

test('picture validation rejects fakes, oversize and too many', async () => {
  const s = await session();
  const notImage = Buffer.from('<?php echo 1; ?> not really an image at all').toString('base64');
  assert.equal((await post(s, { content: 'x y z', images: [{ data: notImage }] })).status, 400);
  assert.equal((await post(s, { content: 'x y z', images: [{ data: '!!!notbase64' }] })).status, 400);
  assert.equal((await post(s, { content: 'x y z', images: [{ data: JPEG }, { data: JPEG }, { data: JPEG }, { data: JPEG }] })).status, 400);
  const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1_600_000, 1)]).toString('base64');
  assert.equal((await post(s, { content: 'x y z', images: [{ data: big }] })).status, 400);
  assert.deepEqual(images.validateImages(undefined), []);
  assert.equal(images.sniff(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)])), 'image/png');
});

test('a retry does not duplicate the learner message', async () => {
  const s = await session();
  await post(s, { content: 'Explain recursion simply' });
  db.prepare("DELETE FROM messages WHERE chat_id = ? AND role = 'assistant'").run(s.chat.id); // the reply failed
  await post(s, { content: 'Explain recursion simply', retry: true });
  const n = db.prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND role = 'user'").get(s.chat.id).n;
  assert.equal(n, 1);
});

test('memory: recalls earlier chats on request, respects the off switch, keeps a profile the learner controls', async () => {
  const s = await session();
  await post(s, { content: 'Teach me about photosynthesis and chlorophyll in leaves' });
  const second = await s.newChat();
  calls = [];
  await post(s, { content: 'Do you remember what we discussed about photosynthesis in my previous chat?' }, second);
  assert.match(sysOf(), /MEMORY \(data/);
  assert.match(sysOf(), /chlorophyll/);
  assert.match(sysOf(), /EARLIER CHATS/);

  // not asked and unrelated: nothing from other chats is injected
  calls = [];
  await post(s, { content: 'What is the capital of Kenya please' }, second);
  assert.doesNotMatch(sysOf(), /chlorophyll/);

  // learner edits the profile; it appears in the prompt; switching memory off removes everything
  const me = await (await fetch(base + '/api/me', { method: 'PATCH', headers: s.h, body: JSON.stringify({ profile: '- Prefers football analogies' }) })).json();
  assert.equal(me.user.profile, '- Prefers football analogies');
  calls = [];
  await post(s, { content: 'Explain gravity to me again' }, second);
  assert.match(sysOf(), /football analogies/);
  await fetch(base + '/api/me', { method: 'PATCH', headers: s.h, body: JSON.stringify({ memoryOn: false }) });
  calls = [];
  await post(s, { content: 'Do you remember photosynthesis from earlier chats?' }, second);
  assert.doesNotMatch(sysOf(), /MEMORY \(data/);
  assert.doesNotMatch(sysOf(), /football/);
});

test('memory: older messages of a long chat are found again', async () => {
  const s = await session();
  const uid = db.prepare('SELECT user_id FROM chats WHERE id = ?').get(s.chat.id).user_id;
  const ins = db.prepare('INSERT INTO messages (chat_id, role, content, created_at) VALUES (?, ?, ?, ?)');
  ins.run(s.chat.id, 'user', 'My goal is to pass the thermodynamics exam in March', 1);
  ins.run(s.chat.id, 'assistant', 'Great, entropy and enthalpy are the core ideas.', 2);
  for (let i = 0; i < 30; i++) ins.run(s.chat.id, i % 2 ? 'assistant' : 'user', `filler message number ${i} about other things`, 10 + i);
  calls = [];
  await post(s, { content: 'Remind me what entropy meant earlier?' });
  assert.match(sysOf(), /EARLIER IN THIS CHAT/);
  assert.match(sysOf(), /thermodynamics exam/);
  assert.match(sysOf(), /entropy and enthalpy/);
  calls = [];
  await post(s, { content: 'Please recap the whole conversation from the start' });
  assert.match(sysOf(), /EARLIER PART OF THIS CHAT/);
  assert.ok(uid);
});

test('the learner profile refreshes in the background every few messages', async () => {
  const s = await session();
  for (let i = 0; i < 6; i++) await post(s, { content: `Question number ${i} about cell biology and mitosis` });
  let row;
  for (let i = 0; i < 40; i++) {
    row = db.prepare('SELECT profile FROM users WHERE email = (SELECT email FROM users ORDER BY id DESC LIMIT 1)').get();
    if (row.profile) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.match(row.profile, /worked examples/);
  assert.ok(calls.some((c) => c.kind === 'profile'));
});

test('memory helpers', () => {
  assert.ok(memory.wantsPast('do you remember my last chat'));
  assert.ok(!memory.wantsPast('what is a database'));
  assert.deepEqual(memory.keywords('Explain photosynthesis and chlorophyll please'), ['photosynthesis', 'chlorophyll']);
});

// ---------- attached projects ----------
const proj = require('../server/project');
const KEYLIKE = 'AIza' + 'A'.repeat(35);

test('project: files are cleaned, secrets masked, parsers run, and the tutor can keep studying it across messages', async () => {
  calls = []; researchCalls = 0;
  const s = await session();
  const files = [
    { path: 'demo/index.html', content: '<!doctype html><html><body><h1>Hi</h1><script src="app.js"></script></body></html>' },
    { path: 'demo/app.js', content: `const KEY = "${KEYLIKE}";\nfunction broken( {\n  return 1;\n}\n` },
    { path: 'demo/.env', content: 'SECRET=abcdefgh12345' },
    { path: 'demo/node_modules/x/index.js', content: 'module.exports = 1' },
    { path: '../../etc/passwd', content: 'root:x:0:0' },
    { path: 'demo/data.bin', content: 'abc\u0000def' },
    { path: 'demo/package.json', content: '{"name":"demo","scripts":{"start":"node app.js"}}' }
  ];
  const r = await post(s, { content: 'Find the bugs in this project', project: { name: 'demo.zip', files } });
  assert.equal(r.status, 200);
  const ev = r.ev.find((e) => e.ev === 'project').data;
  assert.equal(ev.count, 3);
  assert.equal(ev.redacted, 1);
  assert.equal(ev.skipped, 4);
  const sys = sysOf();
  assert.match(sys, /PROJECT ATTACHED BY THE LEARNER/);
  assert.match(sys, /demo\/app\.js \[js\], line \d+, column \d+/);
  assert.match(sys, /REDACTED-GOOGLE-KEY/);
  assert.ok(!sys.includes(KEYLIKE));
  assert.ok(!sys.includes('abcdefgh12345'));
  assert.ok(!sys.includes('root:x:0:0'));
  assert.match(sys, /   2\| function broken/);
  assert.equal(researchCalls, 0);

  const got = await (await fetch(`${base}/api/chats/${s.chat.id}`, { headers: s.h })).json();
  assert.deepEqual({ name: got.project.name, files: got.project.files }, { name: 'demo.zip', files: 3 });
  assert.match(got.messages[0].content, /\[project: demo\.zip \(3 files\)\]$/);
  assert.ok(!JSON.stringify(got).includes(KEYLIKE));

  calls = [];
  await post(s, { content: 'And what does package.json do?' });
  assert.match(sysOf(), /=== demo\/package\.json ===/);

  const del = await fetch(`${base}/api/chats/${s.chat.id}/project`, { method: 'DELETE', headers: s.h });
  assert.equal(del.status, 200);
  assert.equal((await (await fetch(`${base}/api/chats/${s.chat.id}`, { headers: s.h })).json()).project, null);
  calls = [];
  await post(s, { content: 'Tell me about the project again' });
  assert.doesNotMatch(sysOf(), /PROJECT ATTACHED/);
});

test('project: another user cannot touch it, oversize is refused, deleting the chat removes the files', async () => {
  const a = await session();
  await post(a, { content: 'Read this', project: { name: 'p', files: [{ path: 'a.js', content: 'let x = 1;' }] } });
  const b = await session();
  const stolen = await fetch(`${base}/api/chats/${a.chat.id}/project`, { method: 'DELETE', headers: b.h });
  assert.equal(stolen.status, 404);
  const huge = await post(a, { content: 'big', project: { name: 'big', files: Array.from({ length: 5 }, (_, i) => ({ path: `f${i}.txt`, content: 'x'.repeat(150_000) })) } });
  assert.equal(huge.status, 400);
  assert.equal((await post(a, { content: 'bad', project: { name: 'n', files: 'nope' } })).status, 400);
  assert.equal((await post(a, { content: 'bad', project: { name: 'n', files: [{ path: '.env', content: 'A=1' }] } })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM project_files WHERE chat_id = ?').get(a.chat.id).n, 1);
  await fetch(`${base}/api/chats/${a.chat.id}`, { method: 'DELETE', headers: a.h });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM project_files WHERE chat_id = ?').get(a.chat.id).n, 0);
});

test('project: a big project is trimmed to the question but the whole tree is listed', () => {
  const files = [{ path: 'README.md', content: '# Big app\n' + 'intro '.repeat(50) }];
  for (let i = 0; i < 40; i++) files.push({ path: `src/mod${i}.js`, content: `// module ${i}\n` + `const v${i} = ${i};\n`.repeat(250) });
  files.push({ path: 'src/payment/checkout.js', content: 'function checkout(cart) {\n  return cart.total;\n}\n' });
  const ctx = proj.buildProjectContext({ name: 'big', files, query: 'explain the checkout function' });
  assert.match(ctx, /=== src\/payment\/checkout\.js ===/);
  assert.match(ctx, /=== README\.md ===/);
  assert.match(ctx, /not shown, ask the learner/);
  assert.match(ctx, /src\/mod39\.js \(/); // still in the tree
  assert.ok(ctx.length < 110_000);
  assert.equal(proj.cleanPath('a/../b'), null);
  assert.equal(proj.cleanPath('/abs/path.js'), 'abs/path.js');
  assert.equal(proj.redactSecrets('password = "hunter2hunter2"').count, 1);
});

test('the app is not indexed (the landing site is) and robots.txt is served as text', async () => {
  const robots = await fetch(base + '/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.headers.get('content-type'), /text\/plain/);
  assert.match(await robots.text(), /Disallow: \/api\//);
  assert.match(await (await fetch(base + '/')).text(), /<meta name="robots" content="noindex, follow">/);
});
