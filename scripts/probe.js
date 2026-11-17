'use strict';
// Diagnoses Gemma API errors by trying several request shapes on every Gemma model your key can see.
// Run:  node --env-file=.env scripts/probe.js
const key = process.env.GEMMA_API_KEY;
if (!key) {
  console.error('No GEMMA_API_KEY found in .env');
  process.exit(1);
}
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

const shapes = {
  'A minimal (no generationConfig)': () => ({ contents: [{ parts: [{ text: 'Reply with the single word: hello' }] }] }),
  'B original prototype (temp 0.3, 2048 tokens)': () => ({
    contents: [{ parts: [{ text: 'Reply with the single word: hello' }] }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 2048 }
  }),
  'C with role + 300 tokens': () => ({
    contents: [{ role: 'user', parts: [{ text: 'Reply with the single word: hello' }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 300 }
  })
};

async function call(model, body) {
  const res = await fetch(`${BASE}/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return `HTTP ${res.status} ${data.error?.status || ''} ${(data.error?.message || '').slice(0, 80)}`;
  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => !p.thought).map((p) => p.text).join('').trim();
  return `OK  "${text.slice(0, 60)}"${parts.some((p) => p.thought) ? '  (model returned thinking parts)' : ''}`;
}

(async () => {
  const list = await fetch(`${BASE}/models?pageSize=100&key=${encodeURIComponent(key)}`).then((r) => r.json());
  const models = (list.models || []).map((m) => m.name.replace('models/', '')).filter((n) => n.includes('gemma'));
  console.log('Gemma models on your key:', models.join(', ') || '(none)', '\n');
  for (const model of models) {
    console.log(model);
    for (const [name, make] of Object.entries(shapes)) {
      let result;
      try {
        result = await call(model, make());
      } catch (e) {
        result = 'network error: ' + e.message;
      }
      console.log(`  ${name}: ${result}`);
    }
    console.log();
  }
})();
