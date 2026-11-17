'use strict';
// Quick sanity check for your Gemma API key and model name:  npm run check-gemma
const { loadConfig } = require('../server/config');
const { buildContents, streamGemma } = require('../server/gemma');

(async () => {
  const config = loadConfig();
  if (!config.apiKey) {
    console.error('No GEMMA_API_KEY found. Copy .env.example to .env and add your key from https://aistudio.google.com/apikey');
    process.exit(1);
  }
  console.log(`Model: ${config.model} (thinking: ${config.thinking})\nStreaming a short reply...\n`);
  const t0 = Date.now();
  const contents = buildContents('You are a concise study mentor.', [{ role: 'user', content: 'In two sentences, how should a beginner start learning databases?' }]);
  let n = 0;
  try {
    for await (const t of streamGemma({ apiKey: config.apiKey, model: config.model, contents, maxTokens: 300, thinking: config.thinking })) {
      process.stdout.write(t);
      n++;
    }
    console.log(n ? `\n\nOK: received ${n} chunk(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s.` : '\n\nThe API answered but returned no text. Try a different GEMMA_MODEL.');
  } catch (err) {
    console.error(`\nFAILED: ${err.message}\n${err.detail || ''}`);
    if (err.status === 404) console.error('Hint: the model name is wrong. Set GEMMA_MODEL in .env to a Gemma model listed in Google AI Studio.');
    if (err.status === 400 || err.status === 403) console.error('Hint: check that your API key is valid and enabled for the Gemini API.');
    process.exit(1);
  }
})();
