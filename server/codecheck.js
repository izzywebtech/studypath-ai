'use strict';
/**
 * Deterministic syntax checking for code in chat (zero dependencies, never executes anything).
 *   JS    -> V8's own parser via vm.Script (compile only)
 *   JSON  -> JSON.parse with line/column
 *   HTML  -> tag-balance checker, plus inline <script> and <style> checked with the JS/CSS checkers
 *   CSS   -> brace/paren/bracket/string/comment balance
 *   other C-like languages and Python -> bracket balance only (clearly labelled as such)
 * This is the ground truth the tutor must respect: a model can claim "fixed" without fixing anything.
 */
const vm = require('node:vm');

const MAX_CODE = 60_000;

// ---------- helpers ----------

function lineStarts(code) {
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') starts.push(i + 1);
  return starts;
}

function posToLineCol(starts, index) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, col: index - starts[lo] + 1 };
}

const issue = (line, col, message, extra = {}) => ({ line, col, message, ...extra });

// ---------- language detection ----------

const ALIASES = {
  js: 'js', javascript: 'js', mjs: 'js', cjs: 'js', node: 'js',
  json: 'json',
  html: 'html', htm: 'html', xhtml: 'html',
  css: 'css',
  ts: 'brackets', typescript: 'brackets', tsx: 'brackets', jsx: 'brackets',
  java: 'brackets', c: 'brackets', cpp: 'brackets', 'c++': 'brackets', cs: 'brackets', csharp: 'brackets',
  php: 'brackets', go: 'brackets', rust: 'brackets', rs: 'brackets', kotlin: 'brackets', swift: 'brackets',
  py: 'py', python: 'py'
};

function sniffLang(code) {
  const t = code.trim();
  if (/^<!doctype html|^<html[\s>]|^<(head|body|div|section|main|script|style|p|h1|ul|form|table)[\s>]/i.test(t)) return 'html';
  if (/^[[{]/.test(t)) {
    try {
      JSON.parse(t);
      return 'json';
    } catch {
      /* fall through */
    }
  }
  if (/\b(function\s*\w*\s*\(|const\s+\w+\s*=|let\s+\w+\s*=|var\s+\w+\s*=|=>|console\.log|document\.|addEventListener)/.test(t)) return 'js';
  if (/^[\w.#\[\]:>*,\s-]+\{[^}]*:[^}]*\}/m.test(t) && !/\bfunction\b/.test(t)) return 'css';
  return 'unknown';
}

function normLang(label, code) {
  const l = String(label || '').toLowerCase();
  return ALIASES[l] || (l ? 'unknown' : sniffLang(code));
}

// ---------- fenced block extraction ----------

function extractCodeBlocks(text) {
  const blocks = [];
  const re = /^```([^\n`]*)\n([\s\S]*?)^```[ \t]*$/gm;
  let m;
  while ((m = re.exec(String(text)))) {
    const label = m[1].trim().split(/\s+/)[0];
    blocks.push({ label, lang: normLang(label, m[2]), code: m[2], index: m.index });
  }
  return blocks;
}

/** Code the student pasted: fenced blocks, or one unfenced paste that clearly looks like HTML/JS. */
function codeBlocksFromUserMessage(text) {
  const t = String(text);
  const fenced = extractCodeBlocks(t);
  if (fenced.length) return fenced;
  if (t.length > 150 && t.split('\n').length > 4) {
    const lang = sniffLang(t);
    if (lang === 'html' || lang === 'js') return [{ label: '', lang, code: t, index: 0 }];
    if (/<(!doctype|html|body|script)/i.test(t)) return [{ label: '', lang: 'html', code: t, index: 0 }];
  }
  return [];
}

// ---------- bracket scanner (generic) ----------

const PAIRS = { ')': '(', ']': '[', '}': '{' };

function scanBrackets(code, { lineComment = '//', blockComments = true, lineOffset = 0 } = {}) {
  const issues = [];
  const stack = [];
  const starts = lineStarts(code);
  const at = (i) => posToLineCol(starts, i);
  let i = 0;
  while (i < code.length) {
    const c = code[i];
    const two = code.slice(i, i + 2);
    if (blockComments && two === '/*') {
      const end = code.indexOf('*/', i + 2);
      if (end === -1) {
        const p = at(i);
        issues.push(issue(p.line + lineOffset, p.col, 'Comment opened with /* is never closed'));
        return issues;
      }
      i = end + 2;
    } else if (lineComment && code.startsWith(lineComment, i)) {
      const end = code.indexOf('\n', i);
      i = end === -1 ? code.length : end;
    } else if (c === '"' || c === "'" || c === '`') {
      const start = i;
      i++;
      let closed = false;
      while (i < code.length) {
        if (code[i] === '\\') i += 2;
        else if (code[i] === c) {
          closed = true;
          i++;
          break;
        } else if (code[i] === '\n' && c !== '`') break;
        else i++;
      }
      if (!closed) {
        const p = at(start);
        issues.push(issue(p.line + lineOffset, p.col, `Text opened with ${c} is never closed`));
        return issues;
      }
    } else if (c === '(' || c === '[' || c === '{') {
      stack.push({ c, i });
      i++;
    } else if (c === ')' || c === ']' || c === '}') {
      const top = stack.pop();
      if (!top) {
        const p = at(i);
        issues.push(issue(p.line + lineOffset, p.col, `Extra closing ${c} with nothing open to close`));
        return issues;
      }
      if (top.c !== PAIRS[c]) {
        const p = at(i);
        const o = at(top.i);
        issues.push(issue(p.line + lineOffset, p.col, `Found ${c} but the ${top.c} opened on line ${o.line + lineOffset} is still open`));
        return issues;
      }
      i++;
    } else i++;
  }
  for (const open of stack.slice().reverse()) {
    const p = at(open.i);
    issues.push(issue(p.line + lineOffset, p.col, `The ${open.c} opened here is never closed (missing ${open.c === '(' ? ')' : open.c === '[' ? ']' : '}'})`, { kind: 'unclosed' }));
  }
  return issues;
}

// ---------- JavaScript ----------

function compileJs(src) {
  try {
    new vm.Script(src, { filename: 'code.js' });
    return null;
  } catch (e) {
    const stack = String(e.stack || '');
    const m = /^code\.js:(\d+)/m.exec(stack);
    const lines = stack.split('\n');
    const caret = lines.findIndex((l) => /^\s*\^+/.test(l));
    return { line: m ? parseInt(m[1], 10) : null, col: caret >= 0 ? lines[caret].indexOf('^') + 1 : null, message: String(e.message) };
  }
}

const keepNewlines = (s) => s.replace(/[^\n]/g, '');
function stripModuleSyntax(code) {
  return code
    .replace(/^[ \t]*import\s[^;'"]*?from\s*['"][^'"]+['"];?[ \t]*$/gm, keepNewlines)
    .replace(/^[ \t]*import\s*['"][^'"]+['"];?[ \t]*$/gm, keepNewlines)
    .replace(/^([ \t]*)export\s+default\s+/gm, '$1')
    .replace(/^([ \t]*)export\s+(?=(?:async\s+)?(?:function|class|const|let|var)\b)/gm, '$1')
    .replace(/^[ \t]*export\s*\{[^}]*\};?[ \t]*$/gm, keepNewlines);
}

function checkJs(code, lineOffset = 0) {
  let err = compileJs(code);
  if (!err) return [];
  if (/import|export|await/i.test(err.message)) {
    const stripped = stripModuleSyntax(code);
    err = compileJs(stripped);
    if (err && /await/i.test(err.message)) err = compileJs(`(async () => {${stripped}\n})`);
    if (!err) return [];
  }
  const out = [issue(err.line ? err.line + lineOffset : null, err.col, err.message)];
  if (/end of input|missing \)|Unexpected token/i.test(err.message)) {
    const unclosed = scanBrackets(code, { lineOffset }).filter((x) => x.kind === 'unclosed');
    if (unclosed.length) {
      const last = unclosed[0];
      out[0].hint = `Likely cause: ${last.message.toLowerCase()} (line ${last.line}).`;
    }
  }
  return out;
}

// ---------- JSON ----------

function checkJson(code, lineOffset = 0) {
  try {
    JSON.parse(code);
    return [];
  } catch (e) {
    const msg = String(e.message);
    const lc = /line (\d+) column (\d+)/.exec(msg);
    if (lc) return [issue(parseInt(lc[1], 10) + lineOffset, parseInt(lc[2], 10), msg)];
    const pos = /position (\d+)/.exec(msg);
    if (pos) {
      const p = posToLineCol(lineStarts(code), parseInt(pos[1], 10));
      return [issue(p.line + lineOffset, p.col, msg)];
    }
    return [issue(null, null, msg)];
  }
}

// ---------- CSS ----------

function checkCss(code, lineOffset = 0) {
  return scanBrackets(code, { lineComment: null, blockComments: true, lineOffset });
}

// ---------- HTML ----------

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const OPTIONAL_END = new Set(['li', 'p', 'dt', 'dd', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'option', 'optgroup', 'colgroup', 'body', 'html', 'head']);
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title']);

function checkHtml(code, lineOffset = 0) {
  const issues = [];
  const starts = lineStarts(code);
  const lineAt = (i) => posToLineCol(starts, i).line + lineOffset;
  const colAt = (i) => posToLineCol(starts, i).col;
  const stack = [];
  const tagRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<(\/?)([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  let pos = 0;
  let m;

  const checkGap = (from, to) => {
    const gap = code.slice(from, to);
    const bad = gap.search(/<[a-zA-Z/]/);
    if (bad !== -1) issues.push(issue(lineAt(from + bad), colAt(from + bad), 'This tag is never finished: a closing > (or a closing quote inside the tag) is missing'));
  };

  while ((m = tagRe.exec(code))) {
    checkGap(pos, m.index);
    pos = tagRe.lastIndex;
    if (!m[2]) continue; // comment, doctype, CDATA
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    const attrs = m[3] || '';
    const selfClosing = /\/\s*$/.test(attrs);

    if (closing) {
      if (VOID.has(name)) continue;
      const idx = stack.map((s) => s.name).lastIndexOf(name);
      if (idx === -1) {
        issues.push(issue(lineAt(m.index), colAt(m.index), `Closing tag </${name}> has no matching opening <${name}>`));
        continue;
      }
      while (stack.length - 1 > idx) {
        const lost = stack.pop();
        if (!OPTIONAL_END.has(lost.name)) {
          issues.push(issue(lost.line, lost.col, `<${lost.name}> opened here is never closed (found </${name}> on line ${lineAt(m.index)} first)`));
        }
      }
      stack.pop();
      continue;
    }

    if (!VOID.has(name) && !selfClosing) stack.push({ name, line: lineAt(m.index), col: colAt(m.index) });

    if (RAW_TEXT.has(name) && !selfClosing) {
      const closeRe = new RegExp(`</${name}\\s*>`, 'i');
      const rest = code.slice(pos);
      const end = rest.search(closeRe);
      if (end === -1) {
        issues.push(issue(lineAt(m.index), colAt(m.index), `<${name}> is never closed with </${name}>`));
        pos = code.length;
        tagRe.lastIndex = code.length;
        break;
      }
      const inner = rest.slice(0, end);
      const innerOffset = lineAt(pos) - 1; // inner line 1 sits on the tag's own line
      if (name === 'script' && !/\bsrc\s*=/.test(attrs) && !/type\s*=\s*["']?(?!module|text\/javascript|application\/javascript)[^"'\s>]+/i.test(attrs) && inner.trim()) {
        issues.push(...checkJs(inner, innerOffset).map((x) => ({ ...x, where: 'inline <script>' })));
      } else if (name === 'style' && inner.trim()) {
        issues.push(...checkCss(inner, innerOffset).map((x) => ({ ...x, where: 'inline <style>' })));
      }
      pos += end;
      tagRe.lastIndex = pos;
    }
  }
  checkGap(pos, code.length);

  for (const open of stack) {
    if (!OPTIONAL_END.has(open.name)) issues.push(issue(open.line, open.col, `<${open.name}> opened here is never closed`));
  }
  return issues;
}

// ---------- public API ----------

/** @returns {{lang:string, ok:boolean, level:'syntax'|'brackets'|'skipped', issues:object[]}} */
function checkCode(lang, code) {
  if (code.length > MAX_CODE) return { lang, ok: true, level: 'skipped', issues: [], note: 'Too long to check automatically' };
  switch (lang) {
    case 'js': { const issues = checkJs(code); return { lang, ok: !issues.length, level: 'syntax', issues }; }
    case 'json': { const issues = checkJson(code); return { lang, ok: !issues.length, level: 'syntax', issues }; }
    case 'html': { const issues = checkHtml(code); return { lang, ok: !issues.length, level: 'syntax', issues }; }
    case 'css': { const issues = checkCss(code); return { lang, ok: !issues.length, level: 'syntax', issues }; }
    case 'brackets': { const issues = scanBrackets(code); return { lang, ok: !issues.length, level: 'brackets', issues }; }
    case 'py': { const issues = scanBrackets(code, { lineComment: '#', blockComments: false }); return { lang, ok: !issues.length, level: 'brackets', issues }; }
    default: return { lang, ok: true, level: 'skipped', issues: [] };
  }
}

function checkBlocks(blocks) {
  return blocks.map((b, i) => ({ block: i + 1, label: b.label || b.lang, ...checkCode(b.lang, b.code) }));
}

const failed = (results) => results.filter((r) => !r.ok && r.level !== 'skipped');

/** Plain-English lines for prompts and UI. */
function describe(results) {
  const lines = [];
  for (const r of results) {
    for (const x of r.issues) {
      const where = x.where ? ` (${x.where})` : '';
      const pos = x.line ? `line ${x.line}${x.col ? `, column ${x.col}` : ''}` : 'unknown line';
      lines.push(`Code block ${r.block} [${r.lang}]${where}, ${pos}: ${x.message}${x.hint ? ` ${x.hint}` : ''}`);
    }
  }
  return lines;
}

module.exports = { extractCodeBlocks, codeBlocksFromUserMessage, checkCode, checkBlocks, failed, describe, scanBrackets, normLang };
