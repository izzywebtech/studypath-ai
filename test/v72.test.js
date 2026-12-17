'use strict';
const test = require('node:test');
const assert = require('node:assert');
const research = require('../server/research');
const websearch = require('../server/websearch');

test('guessChannel reads the channel from a YouTube title', () => {
  assert.strictEqual(research.guessChannel('Learn Python - Full Course - freeCodeCamp.org'), 'freeCodeCamp.org');
  assert.strictEqual(research.guessChannel('Python tutorial'), '');
});

test('rankChannels favours channels named on several pages', () => {
  const videos = [{ channel: 'Alpha' }, { channel: 'Beta' }, { channel: 'Beta' }];
  const pages = [{ title: 'Best channels', snippet: 'Alpha is great' }, { title: 'x', snippet: 'Alpha again' }];
  assert.strictEqual(research.rankChannels(videos, pages)[0].name, 'Alpha');
});

test('gather blends web, library and YouTube evidence and always offers a safe YouTube search link', async () => {
  const fake = {
    configured: () => true,
    toSourcesAndNotes: websearch.toSourcesAndNotes,
    search: async (q, o) => (o.only
      ? { ok: true, results: [{ title: 'SQL Course - Some Channel', url: 'https://www.youtube.com/watch?v=abc', snippet: '', host: 'youtube.com' }] }
      : { ok: true, results: [{ title: 'Guide', url: 'https://example.org/g', snippet: 'Some Channel is popular', host: 'example.org' }] })
  };
  const g = await research.gather('SQL', { config: {}, websearch: fake, grounding: async () => [{ kind: 'overview', title: 'SQL', meta: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/SQL' }] });
  assert.ok(g.used);
  assert.ok(g.sources.some((s) => /wikipedia/.test(s.url)));
  assert.ok(g.youtube.channels.some((c) => c.name === 'Some Channel'));
  assert.ok(g.resources.some((r) => r.url.startsWith('https://www.youtube.com/results?search_query=SQL')));
  assert.match(g.notes, /YouTube scout/);
});

test('gather never throws when everything fails', async () => {
  const bad = { configured: () => true, toSourcesAndNotes: websearch.toSourcesAndNotes, search: async () => { throw new Error('x'); } };
  const g = await research.gather('SQL', { config: {}, websearch: bad, grounding: async () => { throw new Error('y'); } });
  assert.strictEqual(g.used, false);
});

test('websearch only: restricts to the given domains', async () => {
  websearch._reset();
  let body;
  const f = async (u, o) => { body = JSON.parse(o.body); return { ok: true, json: async () => ({ results: [{ title: 't', url: 'https://www.youtube.com/watch?v=1', content: 'c' }] }) }; };
  const r = await websearch.search('python course', { config: { tavilyKey: 'k', searchProviders: ['tavily'] }, fetchImpl: f, only: ['youtube.com'] });
  assert.deepStrictEqual(body.include_domains, ['youtube.com']);
  assert.strictEqual(r.results.length, 1);
});
