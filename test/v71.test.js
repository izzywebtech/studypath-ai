'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../server/searchpolicy');
const fetchurl = require('../server/fetchurl');
const { cleanMath } = require('../public/mathclean');
const { buildContents } = require('../server/gemma');
const { buildSystemPrompt, OFFICIAL_LINKS } = require('../server/prompt');
const fs = require('node:fs');

test('search policy skips greetings, maths and personal questions, searches when asked', () => {
  for (const t of ['hi', 'hello there', 'thanks a lot', 'what is 12 * 7 + 3', 'who built you?'])
    assert.equal(policy.shouldSearch(t, t.startsWith('who') ? 'personal' : 'chat'), false, t);
  for (const t of ['find me the latest news on Python 3.14', 'recommend resources to learn SQL', 'roadmap for web development'])
    assert.equal(policy.shouldSearch(t, 'research'), true, t);
  assert.ok(policy.maxResults('research') <= 8);
  assert.ok(policy.TRUSTED_DOMAINS.includes('wikipedia.org'));
});

test('link reader refuses private, local and unsafe addresses', () => {
  for (const u of ['http://localhost/x', 'http://127.0.0.1/', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://10.0.0.5/', 'http://192.168.1.1/', 'https://user:pw@example.com/', 'ftp://example.com/', 'https://example.com:8080/', 'http://intranet/', 'http://[::ffff:127.0.0.1]/'])
    assert.equal(fetchurl.checkUrl(u), null, u);
  assert.ok(fetchurl.checkUrl('https://example.com/ok'));
  assert.deepEqual(fetchurl.extractUrls('see https://a.com/x and https://b.org/y, plus https://a.com/x').length, 2);
  assert.match(fetchurl.htmlToText('<html><script>evil()</script><h1>Title</h1><p>Hello world</p></html>').text, /Hello world/);
});

test('maths clean-up removes dollar signs and LaTeX but leaves code and currency', () => {
  assert.equal(cleanMath('Solve $x \\times 2$'), 'Solve x × 2');
  assert.equal(cleanMath('$$E = mc^2$$'), 'E = mc²');
  assert.equal(cleanMath('It costs $5 and then $10'), 'It costs $5 and then $10');
  const code = 'Use `$x` and\n```js\nconst a = `${b}`; // $y$\n```';
  assert.equal(cleanMath(code), code);
});

test('pasted-text markers reach the model as labelled text', () => {
  const c = buildContents('sys', [{ role: 'user', content: 'Explain this\n\n⟦pasted⟧line one⟦/pasted⟧' }]);
  const txt = JSON.stringify(c);
  assert.ok(txt.includes('text the learner pasted'));
  assert.ok(!txt.includes('⟦'));
});

test('prompt knows the maker, treats link content as data, has official links', () => {
  const p = buildSystemPrompt({ user: { name: 'A' }, sources: [], linkBlock: '[1] Page\n<<<\nhello\n>>>' });
  assert.match(p, /ABOUT YOU/);
  assert.match(p, /LINK CONTENT/);
  assert.equal(OFFICIAL_LINKS.length, 6);
});

test('client: chip send has a default argument, export row gone, report and paste wired', () => {
  const js = fs.readFileSync(require('node:path').join(__dirname, '../public/app.js'), 'utf8');
  assert.match(js, /async function send\(text, \{[^}]*\} = \{\}\)/);
  assert.ok(!js.includes('col.append(exportEl(m))'));
  assert.ok(!js.includes("maxlength: '12000'"));
  assert.ok(js.includes('openReport') && js.includes('onComposerPaste') && js.includes('⟦pasted⟧'));
});

test('landing: no llms files, solid footer without the brand', () => {
  const root = require('node:path').join(__dirname, '../landing');
  assert.ok(!fs.existsSync(root + '/src/llms.txt') && !fs.existsSync(root + '/src/llms-full.txt'));
  assert.ok(!/Izzy Web Tech/.test(fs.readFileSync(root + '/partials/footer.html', 'utf8')));
});
