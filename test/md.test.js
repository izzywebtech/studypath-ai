'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderMarkdown } = require('../public/md');

test('escapes raw HTML and script injection', () => {
  const out = renderMarkdown('<script>alert(1)</script> <img src=x onerror=alert(1)>');
  assert.ok(!out.includes('<script'));
  assert.ok(!out.includes('<img'));
  assert.match(out, /&lt;script&gt;/);
});

test('only http(s) links become anchors; javascript: stays inert text', () => {
  const bad = renderMarkdown('[x](javascript:alert(1)) and [y](data:text/html,hi)');
  assert.ok(!/<a /.test(bad));
  const good = renderMarkdown('[Docs](https://developer.mozilla.org/en-US/) ok');
  assert.match(good, /<a href="https:\/\/developer\.mozilla\.org\/en-US\/" target="_blank" rel="noopener noreferrer">Docs<\/a>/);
});

test('quotes in URLs cannot break out of the href attribute', () => {
  const out = renderMarkdown('[x](https://a.com/"onmouseover="alert(1))');
  assert.ok(!/<a [^>]*\sonmouseover=/i.test(out), 'no injected attribute on the anchor');
  assert.match(out, /&quot;/);
});

test('headings, lists, bold, code, tables render', () => {
  const out = renderMarkdown('## Title\n\n1. **one**\n2. two\n\n- a\n- b\n\n`code`\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```\nlet x = 1 < 2;\n```');
  assert.match(out, /<h3>Title<\/h3>/);
  assert.match(out, /<ol><li><strong>one<\/strong><\/li><li>two<\/li><\/ol>/);
  assert.match(out, /<ul><li>a<\/li><li>b<\/li><\/ul>/);
  assert.match(out, /<code>code<\/code>/);
  assert.match(out, /<th>A<\/th>/);
  assert.match(out, /<td>2<\/td>/);
  assert.match(out, /let x = 1 &lt; 2;/);
});

test('partial/streaming input never throws', () => {
  for (const s of ['', '**bol', '```\nunclosed', '| a |\n|--', '[x](http', '1.', '#', '> ']) assert.doesNotThrow(() => renderMarkdown(s));
});
