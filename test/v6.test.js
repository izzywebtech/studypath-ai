'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');
const { markdownToDocx } = require('../server/docx');
const { createApp } = require('../server/index');
const { openDb } = require('../server/db');
const { loadConfig } = require('../server/config');
const { buildContents, collect } = require('../server/gemma');
const { buildSystemPrompt } = require('../server/prompt');

function unzip(buf) {
  const files = {};
  let off = 0;
  while (buf.readUInt32LE(off) === 0x04034b50) {
    const method = buf.readUInt16LE(off + 8);
    const csize = buf.readUInt32LE(off + 18);
    const nlen = buf.readUInt16LE(off + 26);
    const elen = buf.readUInt16LE(off + 28);
    const name = buf.toString('utf8', off + 30, off + 30 + nlen);
    const data = buf.subarray(off + 30 + nlen + elen, off + 30 + nlen + elen + csize);
    files[name] = method === 8 ? zlib.inflateRawSync(data).toString('utf8') : data.toString('utf8');
    off += 30 + nlen + elen + csize;
  }
  return files;
}

test('docx is a valid zip with headings, tables, code and escaped text', () => {
  const f = unzip(markdownToDocx({ title: 'T', markdown: '# Hello <World> & co\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```js\nconst a = 1 < 2;\n```\n\n- one\n- two\n', footer: 'foot' }));
  assert.ok(f['[Content_Types].xml'] && f['word/styles.xml'] && f['word/document.xml']);
  assert.match(f['word/document.xml'], /w:pStyle w:val="Heading1"/);
  assert.match(f['word/document.xml'], /Hello &lt;World&gt; &amp; co/);
  assert.match(f['word/document.xml'], /<w:tbl>/);
  assert.match(f['word/document.xml'], /const a = 1 &lt; 2;/);
  assert.match(f['word/document.xml'], /foot/);
});

test('system prompt teaches any stack and uses the deep-dive lesson shape', () => {
  const p = buildSystemPrompt({ user: { name: 'A', level: 'Self-learner', experience: 'Beginner', language: 'English' }, sources: [], searchState: 'skipped' });
  assert.match(p, /Python, Django/);
  assert.match(p, /DEEP-DIVE TEACHING/);
  assert.match(p, /two pictures/);
  assert.doesNotMatch(p, /Izzy Web Tech/);
});

let server, base;
before(async () => {
  const config = { ...loadConfig({}), publicDir: path.join(__dirname, '..', 'public'), mock: false, apiKey: 'x', grounding: false };
  const gemma = { buildContents, collect, research: async () => ({ text: '', sources: [], queries: [] }), stream: () => (async function* () { yield 'ok'; })() };
  server = http.createServer(createApp({ db: openDb(':memory:'), config, gemma }));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('export endpoint needs a login and returns a .docx', async () => {
  const anon = await fetch(base + '/api/export/docx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'x' }) });
  assert.equal(anon.status, 401);
  const r = await fetch(base + '/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ada', email: 'ada@x.co', password: 'password123' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const ok = await fetch(base + '/api/export/docx', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ title: 'My notes!', content: '## Hi\n\ntext' }) });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-disposition'), /My-notes\.docx/);
  assert.ok(unzip(Buffer.from(await ok.arrayBuffer()))['word/document.xml']);
  const empty = await fetch(base + '/api/export/docx', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ content: '  ' }) });
  assert.equal(empty.status, 400);
});
