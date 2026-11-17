'use strict';
const crypto = require('node:crypto');

/** Pull the first balanced {...} JSON object out of model output (handles stray prose or fences). */
function extractJson(text) {
  const s = String(text).replace(/```(?:json)?/gi, '');
  const start = s.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(s.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Validate a model-produced quiz. Invalid questions are dropped; returns [] if unusable. */
function parseQuiz(text) {
  const data = extractJson(text);
  const list = Array.isArray(data?.questions) ? data.questions : [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item.q !== 'string' || !item.q.trim()) continue;
    if (!Array.isArray(item.options) || item.options.length !== 4) continue;
    if (!item.options.every((o) => typeof o === 'string' && o.trim())) continue;
    if (new Set(item.options.map((o) => o.trim().toLowerCase())).size !== 4) continue;
    if (!Number.isInteger(item.answer) || item.answer < 0 || item.answer > 3) continue;
    out.push({
      q: item.q.trim().slice(0, 400),
      options: item.options.map((o) => o.trim().slice(0, 200)),
      answer: item.answer,
      explanation: typeof item.explanation === 'string' ? item.explanation.trim().slice(0, 400) : ''
    });
  }
  return out;
}

/** Models tend to favour certain answer positions; shuffle so position carries no signal. */
function shuffleQuestion(q) {
  const idx = [0, 1, 2, 3];
  for (let i = idx.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return {
    ...q,
    options: idx.map((i) => q.options[i]),
    answer: idx.indexOf(q.answer)
  };
}

function gradeQuiz(questions, answers, passPercent) {
  const results = questions.map((q, i) => ({
    correct: answers[i] === q.answer,
    answer: q.answer,
    explanation: q.explanation
  }));
  const score = results.filter((r) => r.correct).length;
  const total = questions.length;
  const percent = Math.round((score / total) * 100);
  return { results, score, total, percent, passed: percent >= passPercent };
}

module.exports = { extractJson, parseQuiz, shuffleQuestion, gradeQuiz };
