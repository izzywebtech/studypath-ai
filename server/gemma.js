'use strict';

const RETRY_DELAY_MS = Number(process.env.GEMMA_RETRY_DELAY_MS) || 1500;
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Build the `contents` array for the Gemini API.
 * The system prompt is prepended to the first user turn. (Gemma 4 accepts a separate system
 * instruction but Gemma 3 does not, so this works with both.) Consecutive same-role turns are merged
 * (a failed generation can leave two user messages in a row).
 */
function buildContents(system, history) {
  const turns = [];
  for (const m of history) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.parts[0].text += `\n\n${m.content}`;
    else turns.push({ role, parts: [{ text: m.content }] });
  }
  if (!turns.length || turns[0].role !== 'user') turns.unshift({ role: 'user', parts: [{ text: 'Hello' }] });
  turns[0].parts[0].text = `${system}\n\n---\n\nStudent message:\n${turns[0].parts[0].text}`;
  return turns;
}

/**
 * Gemma 4 "thinks" silently before answering, which can add many seconds before the first word.
 * thinkingLevel MINIMAL turns that off (documented by Google). GEMMA_THINKING=off sends nothing.
 */
function genConfig({ temperature, maxTokens, thinking }) {
  const cfg = { temperature, maxOutputTokens: maxTokens };
  if (thinking && thinking !== 'off') cfg.thinkingConfig = { thinkingLevel: String(thinking).toUpperCase() };
  return cfg;
}

// If the API ever rejects thinkingConfig for a model, remember it and stop sending it.
let thinkingRejected = false;
const rejectsThinking = (err, opts) =>
  err.status === 400 && opts.thinking && opts.thinking !== 'off' && /think/i.test(err.detail || '');

function httpError(res, detail) {
  const err = new Error(`Gemma API error ${res.status}`);
  err.status = res.status;
  err.detail = String(detail || '').slice(0, 300);
  return err;
}

/** One-shot (non-streaming) call. Mirrors the request shape of the original StudyPath prototype. */
async function generateOnce({ apiKey, model, contents, maxTokens = 2048, temperature = 0.4, thinking, signal }) {
  const res = await fetch(`${API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents, generationConfig: genConfig({ temperature, maxTokens, thinking }) }),
    signal
  });
  if (!res.ok) throw httpError(res, await res.text().catch(() => ''));
  const data = await res.json();
  return (data.candidates?.[0]?.content?.parts || [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
}

/**
 * Stream text from Gemma. If streaming fails with a server error (or returns nothing) before any text
 * was produced, fall back to a single non-streaming request so the student still gets an answer.
 * Client errors (bad key, wrong model, rate limit) are NOT retried; they are surfaced as-is.
 */
async function* streamGemma(input) {
  const opts = { ...input, thinking: thinkingRejected ? 'off' : input.thinking };
  let yielded = false;
  try {
    for await (const t of streamOnly(opts)) {
      yielded = true;
      yield t;
    }
    if (yielded) return;
  } catch (err) {
    if (!yielded && rejectsThinking(err, opts)) {
      thinkingRejected = true;
      console.warn('[gemma] model rejected thinkingConfig; continuing without it');
      yield* streamGemma({ ...opts, thinking: 'off' });
      return;
    }
    const retryable = !err.status || err.status >= 500;
    if (yielded || opts.signal?.aborted || !retryable) throw err;
    console.warn(`[gemma] streaming failed (${err.status || err.message}); retrying without streaming`);
  }
  // Google's API sometimes returns a transient 5xx/429. Try the one-shot call up to 3 times with a short pause.
  let text;
  for (let attempt = 0; ; attempt++) {
    try {
      text = await generateOnce(opts);
      break;
    } catch (err) {
      if (rejectsThinking(err, opts)) {
        thinkingRejected = true;
        opts.thinking = 'off';
        continue;
      }
      const transient = err.status === 429 || err.status >= 500;
      if (!transient || attempt >= 2 || opts.signal?.aborted) throw err;
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * (attempt + 1)));
    }
  }
  if (text) yield text;
}

/** Stream text chunks from Gemma. Skips "thought" parts so reasoning never reaches the student. */
async function* streamOnly({ apiKey, model, contents, maxTokens = 2048, temperature = 0.4, thinking, signal }) {
  const res = await fetch(`${API_BASE}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ contents, generationConfig: genConfig({ temperature, maxTokens, thinking }) }),
    signal
  });

  if (!res.ok) throw httpError(res, await res.text().catch(() => ''));

  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let data;
      try {
        data = JSON.parse(payload);
      } catch {
        continue;
      }
      const parts = data.candidates?.[0]?.content?.parts || [];
      for (const p of parts) {
        if (p.thought) continue;
        if (typeof p.text === 'string' && p.text) yield p.text;
      }
    }
  }
}

// ---------- Demo mode (no API key) ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mockQuizJson(topic) {
  const t = topic || 'this topic';
  const qs = Array.from({ length: 8 }, (_, i) => ({
    q: `Demo question ${i + 1}: which statement about ${t} is most accurate?`,
    options: ['The correct statement', 'A plausible distractor', 'An unrelated claim', 'An outdated claim'],
    answer: 0,
    explanation: 'Demo mode: set GEMMA_API_KEY to get real, topic-specific questions.'
  }));
  return JSON.stringify({ questions: qs });
}

async function* mockStream({ kind, topic, lastUser }) {
  if (kind === 'factcheck') {
    yield JSON.stringify({ claims: [{ claim: 'Demo mode: no real fact-check was run.', verdict: 'doubtful', note: 'Set GEMMA_API_KEY for a real review.' }] });
    return;
  }
  if (kind === 'course') {
    yield `# Demo course: ${topic || 'your topic'}\n\n## Module 1: Foundations\n\nDemo mode: set GEMMA_API_KEY to generate a real course.\n\nAnalogy: a placeholder is like a signpost with no town yet.\n\n## Summary\n\n- Placeholder content.`;
    return;
  }
  if (kind === 'quiz') {
    yield mockQuizJson(topic);
    return;
  }
  const t = (lastUser || topic || 'your topic').slice(0, 80);
  const text = `**Demo mode** - no \`GEMMA_API_KEY\` is set, so this is a placeholder answer.

## Roadmap for: ${t}

1. **Foundations** (1 week): learn the core vocabulary and the big picture.
2. **Guided practice** (2 weeks): work through small exercises every day.
3. **Build something small** (1 week): apply what you learned.
4. **Review and test yourself** (ongoing): use the quiz button below.

Add your Gemma API key to \`.env\` to get real, personalised answers with verified sources.`;
  for (const word of text.split(/(?<=\s)/)) {
    yield word;
    await sleep(12);
  }
}

/** Unified entry point used by the server. */
function stream({ config, contents, kind = 'chat', topic = '', lastUser = '', signal }) {
  if (config.mock) return mockStream({ kind, topic, lastUser });
  return streamGemma({
    apiKey: config.apiKey,
    model: config.model,
    contents,
    maxTokens: kind === 'quiz' ? 8192 : ['course', 'factcheck'].includes(kind) ? 6144 : 2048,
    temperature: kind === 'quiz' ? 0.5 : kind === 'factcheck' ? 0.1 : 0.4,
    thinking: config.thinking,
    signal
  });
}

/**
 * Transcribe a short audio clip with a Gemini model, server side, so the result does not depend on
 * the phone's own speech recognition (iOS Safari's is unreliable). Audio goes to Google; we do not store it.
 * Model names change over time, so if the configured one is not available we discover a working "flash" model.
 */
const TRANSCRIBE_RETRY_MS = Number(process.env.TRANSCRIBE_RETRY_MS) || 1200;
let discovered = null;
async function discoverModels(config, signal) {
  if (discovered) return discovered;
  try {
    const res = await fetch(`${API_BASE}?pageSize=200`, { headers: { 'x-goog-api-key': config.apiKey }, signal });
    if (!res.ok) return [];
    const list = (await res.json()).models || [];
    discovered = list
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name).replace(/^models\//, ''))
      .filter((n) => /^gemini-/.test(n) && /flash/.test(n) && !/(image|tts|live|audio|embedding|robotics|computer|lite|thinking)/.test(n))
      .sort()
      .reverse()
      .slice(0, 3);
  } catch {
    discovered = [];
  }
  return discovered;
}

async function transcribeWith(model, { config, audioBase64, mimeType, prompt, signal }, thinking) {
  const generationConfig = { temperature: 0, maxOutputTokens: 2048 };
  if (thinking) generationConfig.thinkingConfig = { thinkingLevel: 'minimal' };
  const res = await fetch(`${API_BASE}/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType, data: audioBase64 } }] }], generationConfig }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)].filter(Boolean))
  });
  if (!res.ok) throw httpError(res, await res.text().catch(() => ''));
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('').trim();
  return text === '[no speech]' ? '' : text;
}

async function transcribe({ config, audioBase64, mimeType, language = 'English', signal }) {
  if (config.mock) return 'This is a demo transcript. Set GEMMA_API_KEY to transcribe your real voice.';
  const prompt =
    `Transcribe this audio exactly as spoken. The speaker may use ${language}, English, Nigerian Pidgin, Hausa, Yoruba or Igbo, ` +
    'and may mix them. Keep the words in the language they were spoken. Add normal punctuation. Do not translate, summarise, ' +
    'answer, or add anything. If there is no intelligible speech, return exactly: [no speech]';
  const args = { config, audioBase64, mimeType, prompt, signal };
  let lastErr;
  async function tryModel(model) {
    let thinking = true;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await transcribeWith(model, args, thinking);
      } catch (err) {
        if (signal?.aborted) throw err;
        if (err.name === 'TimeoutError' || err.name === 'AbortError') err.timeout = true;
        if (thinking && err.status === 400 && /think/i.test(err.detail || '')) {
          thinking = false;
          continue;
        }
        if ((err.status === 429 || err.status >= 500 || err.timeout) && attempt < 2) {
          await new Promise((r) => setTimeout(r, TRANSCRIBE_RETRY_MS));
          continue;
        }
        throw err;
      }
    }
  }
  const candidates = [config.transcribeModel];
  for (let i = 0; i < candidates.length; i++) {
    try {
      return await tryModel(candidates[i]);
    } catch (err) {
      lastErr = err;
      if (signal?.aborted) throw err;
      // Model missing or not allowed: look up which Gemini flash models this key can really use.
      if (i === 0 && candidates.length === 1 && [400, 403, 404].includes(err.status)) {
        for (const m of await discoverModels(config, signal)) if (!candidates.includes(m)) candidates.push(m);
      }
    }
  }
  throw lastErr;
}

/**
 * Web research with Grounding with Google Search (Gemini models only; Gemma cannot search).
 * Returns notes written from live search results, the web sources used, and Google's Search Suggestions HTML.
 */
async function research({ config, prompt, signal }) {
  if (config.mock) {
    return { text: '- Demo research note (no live search in demo mode). [1]', sources: [{ kind: 'web', title: 'example.org', meta: 'demo', url: 'https://example.org/' }], queries: ['demo'], suggestHtml: '' };
  }
  const call = async (model) => {
    const res = await fetch(`${API_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0.1, maxOutputTokens: 2048 } }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)].filter(Boolean))
    });
    if (!res.ok) throw httpError(res, await res.text().catch(() => ''));
    return res.json();
  };
  let data;
  try {
    data = await call(config.researchModel);
  } catch (err) {
    if (![400, 403, 404].includes(err.status)) throw err;
    const alt = (await discoverModels(config, signal)).find((m) => m !== config.researchModel);
    if (!alt) throw err;
    data = await call(alt);
  }
  const cand = data.candidates?.[0] || {};
  const text = (cand.content?.parts || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('').trim();
  const gm = cand.groundingMetadata || {};
  const seen = new Set();
  const sources = [];
  for (const ch of gm.groundingChunks || []) {
    const u = ch.web?.uri;
    if (!u || !/^https:\/\//i.test(u) || seen.has(u)) continue;
    seen.add(u);
    sources.push({ kind: 'web', title: String(ch.web.title || 'Web page').slice(0, 120), meta: 'Google Search', url: u });
  }
  return { text, sources: sources.slice(0, 8), queries: gm.webSearchQueries || [], suggestHtml: gm.searchEntryPoint?.renderedContent || '' };
}

async function collect(gen) {
  let out = '';
  for await (const t of gen) out += t;
  return out;
}

module.exports = { buildContents, stream, collect, streamGemma, transcribe, research };
