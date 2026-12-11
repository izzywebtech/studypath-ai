/* Turns LaTeX-style maths ($x^2$, \times, \frac{a}{b}) into plain readable text. Used by the page and by the server, so
   saved answers and exports are clean too. Code (fenced blocks and `inline code`) is never touched. */
(function (root) {
  'use strict';

  const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', n: 'ⁿ', '+': '⁺', '-': '⁻' };
  const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉' };
  const WORDS = {
    times: '×', div: '÷', cdot: '·', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', infty: '∞',
    pi: 'π', theta: 'θ', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', lambda: 'λ', mu: 'μ', sigma: 'σ', Sigma: 'Σ', omega: 'ω',
    rightarrow: '→', to: '→', leftarrow: '←', Rightarrow: '⇒', in: '∈', cup: '∪', cap: '∩', sum: 'Σ', ldots: '…', dots: '…', degree: '°', circ: '°'
  };

  const mapAll = (s, table) => (s.split('').every((c) => table[c]) ? s.split('').map((c) => table[c]).join('') : null);

  function latex(s) {
    let t = s;
    for (let i = 0; i < 3; i++) {
      t = t.replace(/\\d?frac\{([^{}]*)\}\{([^{}]*)\}/g, (m, a, b) => (/^[\w.]+$/.test(a) && /^[\w.]+$/.test(b) ? `${a}/${b}` : `(${a})/(${b})`));
      t = t.replace(/\\sqrt\{([^{}]*)\}/g, (m, a) => (/^[\w.]+$/.test(a) ? `√${a}` : `√(${a})`));
      t = t.replace(/\\(?:text|mathrm|mathbf|textbf|mathit|operatorname)\{([^{}]*)\}/g, '$1');
    }
    t = t.replace(/\\sqrt\s*(\w)/g, '√$1');
    t = t.replace(/\\(left|right|big|Big|bigg)\b\s*/g, '').replace(/\\[,;:! ]/g, ' ').replace(/\\\\/g, ' ');
    t = t.replace(/\\([A-Za-z]+)/g, (m, w) => WORDS[w] || m);
    t = t.replace(/\^\{([^{}]*)\}/g, (m, a) => mapAll(a, SUP) || `^(${a})`).replace(/\^(\w)/g, (m, a) => SUP[a] || `^${a}`);
    t = t.replace(/_\{([^{}]*)\}/g, (m, a) => mapAll(a, SUB) || `_${a}`).replace(/_(\d)/g, (m, a) => SUB[a]);
    return t.replace(/[{}]/g, '').replace(/ {2,}/g, ' ').trim();
  }

  /** Runs fn on the text outside code. */
  function outside(text, fn) {
    return String(text).split(/(```[\s\S]*?```|`[^`\n]*`)/g).map((p, i) => (i % 2 ? p : fn(p))).join('');
  }

  function cleanMath(text) {
    if (!text || (text.indexOf('$') < 0 && text.indexOf('\\') < 0)) return text;
    return outside(text, (part) => {
      let p = part;
      p = p.replace(/\$\$([\s\S]{1,300}?)\$\$/g, (m, a) => latex(a));
      p = p.replace(/\\\[([\s\S]{1,300}?)\\\]/g, (m, a) => latex(a));
      p = p.replace(/\\\(([\s\S]{1,200}?)\\\)/g, (m, a) => latex(a));
      // $...$ only when it looks like maths, so "costs $5 and $10" is left alone
      p = p.replace(/\$(?=\S)([^$\n]{1,120}?)(?<=\S)\$/g, (m, a) => (/^\d+(\.\d+)?$/.test(a) || /[A-Za-z\\^_=+\-*/<>()×÷]/.test(a) ? latex(a) : m));
      p = p.replace(/\\([A-Za-z]+)/g, (m, w) => WORDS[w] || m);
      return p;
    });
  }

  const api = { cleanMath, latex };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.cleanMath = cleanMath;
})(typeof window !== 'undefined' ? window : globalThis);
