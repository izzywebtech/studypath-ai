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
    maxTokens: ['quiz', 'course', 'factcheck'].includes(kind) ? 4096 : 2048,
    temperature: kind === 'quiz' ? 0.5 : kind === 'factcheck' ? 0.1 : 0.4,
    thinking: config.thinking,
    signal
  });
}

/**
 * Transcribe a short audio clip with a Gemini model, server side, so the result does not depend on
 * the phone's own speech recognition (iOS Safari's is unreliable). Audio goes to Google; we do not store it.
 */
async function transcribe({ config, audioBase64, mimeType, language = 'English', signal }) {
  if (config.mock) return 'This is a demo transcript. Set GEMMA_API_KEY to transcribe your real voice.';
  const prompt =
    `Transcribe this audio exactly as spoken. The speaker may use ${language}, English, Nigerian Pidgin, Hausa, Yoruba or Igbo, ` +
    'and may mix them. Keep the words in the language they were spoken. Add normal punctuation. Do not translate, summarise, ' +
    'answer, or add anything. If there is no intelligible speech, return exactly: [no speech]';
  const res = await fetch(`${API_BASE}/${encodeURIComponent(config.transcribeModel)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType, data: audioBase64 } }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 2048 }
    }),
    signal
  });
  if (!res.ok) throw httpError(res, await res.text().catch(() => ''));
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('').trim();
  return text === '[no speech]' ? '' : text;
}

async function collect(gen) {
  let out = '';
  for await (const t of gen) out += t;
  return out;
}

module.exports = { buildContents, stream, collect, streamGemma, transcribe };
