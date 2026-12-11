'use strict';
// Deterministic checks that run on every answer before it is saved. No extra model call, so they cost no quota or time.

const { cleanMath } = require('../public/mathclean.js');

const FENCE = /(```[\s\S]*?```|`[^`\n]*`)/g;

/** Applies fn to the parts of the text that are not code (fenced blocks and inline code are left alone). */
function outsideCode(text, fn) {
  return String(text).split(FENCE).map((part, i) => (i % 2 === 1 ? part : fn(part))).join('');
}

/** Pulls <next>...</next> follow-up suggestions out of the reply. Also drops a tag that was cut off mid-way. */
function extractNext(text) {
  const nexts = [];
  let out = String(text).replace(/<next>([\s\S]*?)<\/next>/gi, (m, t) => {
    const clean = t.replace(/[\u0000-\u001f]/g, ' ').replace(/^["'“”]+|["'“”]+$/g, '').replace(/\s+/g, ' ').trim();
    if (clean.length >= 3 && clean.length <= 120 && nexts.length < 2 && !nexts.includes(clean)) nexts.push(clean);
    return '';
  });
  out = out.replace(/<next>[\s\S]*$/i, '').replace(/<\/?next>/gi, '');
  return { text: out.replace(/\n{3,}/g, '\n\n').trimEnd(), nexts };
}

/** Removes [n] markers that point at a source that does not exist. */
function cleanCitations(text, sourceCount) {
  let removed = 0;
  const out = outsideCode(text, (part) =>
    part.replace(/\s?\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g, (m, list) => {
      const nums = list.split(',').map((n) => Number(n.trim()));
      const good = nums.filter((n) => n >= 1 && n <= sourceCount);
      if (good.length === nums.length) return m;
      removed += nums.length - good.length;
      return good.length ? ` [${good.join(', ')}]` : '';
    })
  );
  return { text: out, removed };
}

const norm = (u) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, '').toLowerCase()}${x.pathname.replace(/\/+$/, '')}${x.search}`;
  } catch {
    return '';
  }
};

/**
 * Keeps only links the answer is allowed to contain: the numbered sources, the home pages of the trusted
 * learning platforms, this project's own pages, and anything the learner pasted. Anything else may be invented.
 */
function checkLinks(text, { sources = [], userText = '', trusted = [], own = [] } = {}) {
  const allowed = new Set([...sources.map((s) => norm(s.url)), ...[...userText.matchAll(/https?:\/\/[^\s)<>"']+/g)].map((m) => norm(m[0]))]);
  const homes = new Set(trusted.map(norm));
  const ownHosts = new Set(own.map((u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }));
  const ok = (u) => {
    const n = norm(u);
    if (!n) return false;
    if (allowed.has(n) || homes.has(n)) return true;
    return ownHosts.has(n.split('/')[0].split('?')[0]);
  };
  let removed = 0;
  const out = outsideCode(text, (part) => {
    part = part.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^)\s]+)\)/g, (m, label, url) => (ok(url) ? m : (removed++, label)));
    part = part.replace(/(^|[\s(])(https?:\/\/[^\s)<>"']+[^\s).,;:!?<>"'])/g, (m, pre, url) => (ok(url) ? m : (removed++, `${pre}(link removed)`)));
    return part;
  });
  return { text: out, removed };
}

/** Runs every check. Returns the cleaned text, the follow-ups, and what was changed. */
function finalize(reply, { sources = [], userText = '', trusted = [], own = [] } = {}) {
  const n = extractNext(cleanMath(reply));
  const c = cleanCitations(n.text, sources.length);
  const l = checkLinks(c.text, { sources, userText, trusted, own });
  let text = l.text;
  if (l.removed) text += '\n\n_I removed a link I could not verify. Ask me to search for the official page and I will find a real one._';
  return { text, nexts: n.nexts, removedLinks: l.removed, removedCitations: c.removed };
}

/** The prompt that writes a chat title once there is enough conversation to name. */
function titlePrompt(messages, language) {
  const lines = messages.slice(0, 4).map((m) => `${m.role === 'user' ? 'Learner' : 'Tutor'}: ${String(m.content).replace(/\s+/g, ' ').slice(0, 280)}`).join('\n');
  return `Write a short title for this study conversation.\nRules: 3 to 6 words, specific to what the learner is actually learning or doing, no quotes, no full stop, no emoji, not a copy of their first sentence.${language && language !== 'English' ? ` Write it in ${language}.` : ''}\nReply with the title only.\n\n${lines}`;
}

function cleanTitle(raw) {
  const first = String(raw || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  const t = first.replace(/^(title\s*[:\-]\s*)/i, '').replace(/[*_#`"“”]+/g, '').replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();
  if (t.length < 3) return '';
  return t.length > 60 ? t.slice(0, 60).replace(/\s+\S*$/, '') : t;
}

module.exports = { extractNext, cleanCitations, checkLinks, finalize, titlePrompt, cleanTitle, outsideCode };
