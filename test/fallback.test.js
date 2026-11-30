'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const g = require('../server/gemma');

function sse(text) {
  const enc = new TextEncoder();
  const body = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`));
      c.close();
    }
  });
  return { ok: true, status: 200, body, json: async () => ({}), text: async () => '' };
}
const quota = { ok: false, status: 429, text: async () => '{"error":{"code":429,"message":"You exceeded your current quota. Please retry in 30s"}}', json: async () => ({}) };

test('chat falls back to the next model on 429 and skips the cooling model next time', async () => {
  const real = global.fetch;
  const seen = [];
  global.fetch = async (url) => {
    const m = String(url).match(/models\/([^:]+):/)?.[1];
    seen.push(m);
    return m === 'model-a-test' ? quota : sse(`from ${m}`);
  };
  try {
    const config = { apiKey: 'k', model: 'model-a-test', fallbackModels: ['model-b-test'], thinking: 'off', mock: false };
    const contents = [{ role: 'user', parts: [{ text: 'hi' }] }];
    assert.equal(await g.collect(g.stream({ config, contents })), 'from model-b-test');
    assert.deepEqual(seen, ['model-a-test', 'model-b-test']);
    seen.length = 0;
    assert.equal(await g.collect(g.stream({ config, contents })), 'from model-b-test');
    assert.deepEqual(seen, ['model-b-test'], 'the model on cooldown is skipped');
  } finally {
    global.fetch = real;
  }
});

test('research falls back to the next model on 429', async () => {
  const real = global.fetch;
  const seen = [];
  global.fetch = async (url) => {
    const m = String(url).match(/models\/([^:]+):/)?.[1];
    seen.push(m);
    if (m === 'research-a-test') return quota;
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '- fact' }] }, groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.com/x', title: 'Example' } }], webSearchQueries: ['q'] } }] }), text: async () => '' };
  };
  try {
    const r = await g.research({ config: { apiKey: 'k', researchModel: 'research-a-test', researchFallbackModels: ['research-b-test'], mock: false }, prompt: 'p' });
    assert.equal(r.sources[0].url, 'https://example.com/x');
    assert.deepEqual(seen, ['research-a-test', 'research-b-test']);
  } finally {
    global.fetch = real;
  }
});

test('an OpenAI-compatible provider is the last resort', async () => {
  const real = global.fetch;
  global.fetch = async (url) => {
    if (String(url).includes('generativelanguage')) return { ok: false, status: 503, text: async () => 'down', json: async () => ({}) };
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'backup answer' } }] })}\n\ndata: [DONE]\n\n`));
        c.close();
      }
    });
    return { ok: true, status: 200, body, text: async () => '' };
  };
  process.env.GEMMA_RETRY_DELAY_MS = '1';
  try {
    const config = { apiKey: 'k', model: 'only-model-test', fallbackModels: [], thinking: 'off', mock: false, fallbackBaseUrl: 'https://api.example.com/v1', fallbackApiKey: 'x', fallbackModel: 'm' };
    assert.equal(await g.collect(g.stream({ config, contents: [{ role: 'user', parts: [{ text: 'hi' }] }] })), 'backup answer');
  } finally {
    global.fetch = real;
  }
});
