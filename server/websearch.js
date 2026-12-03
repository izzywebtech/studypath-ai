'use strict';
// Live web search through a real search API (Tavily and/or Brave). It does not use the Gemini quota,
// and if one provider is out of credits or down, the next one answers.

const TIMEOUT_MS = 12_000;
const cooldown = new Map(); // provider -> timestamp (ms) until it is skipped
const cache = new Map(); // normalized query -> { at, value }
const CACHE_MAX = 200;

const host = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};
const strip = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** Turns "search the web for X" style messages into a clean query. */
function toQuery(text) {
  let q = String(text || '').replace(/\s+/g, ' ').trim();
  q = q.replace(/^(please\s+)?(can you\s+|could you\s+)?(search|google|look up|lookup|find|check)( the web| online| the internet| on google)?( for| about| up)?\s+/i, '');
  q = q.replace(/\b(on the web|online|on the internet)\s*[.?!]*$/i, '');
  return q.slice(0, 220).trim() || String(text || '').slice(0, 220);
}

const providers = {
  async tavily(query, { key, signal, fetchImpl }) {
    const res = await fetchImpl('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, max_results: 6, search_depth: 'basic', include_answer: false }),
      signal
    });
    if (!res.ok) throw Object.assign(new Error(`tavily ${res.status}`), { status: res.status });
    const data = await res.json();
    return (data.results || []).map((r) => ({ title: strip(r.title), url: r.url, snippet: strip(r.content) }));
  },
  async brave(query, { key, signal, fetchImpl }) {
    const res = await fetchImpl(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=6&safesearch=moderate`, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': key },
      signal
    });
    if (!res.ok) throw Object.assign(new Error(`brave ${res.status}`), { status: res.status });
    const data = await res.json();
    return (data.web?.results || []).map((r) => ({ title: strip(r.title), url: r.url, snippet: strip([r.description, ...(r.extra_snippets || []).slice(0, 1)].join(' ')) }));
  }
};

const keyOf = (config, name) => (name === 'tavily' ? config.tavilyKey : name === 'brave' ? config.braveKey : '');
const active = (config) => (config.searchProviders || ['tavily', 'brave']).filter((n) => providers[n] && keyOf(config, n));
const configured = (config) => active(config).length > 0;

function coolFor(status) {
  if (status === 429) return 60_000; // rate limit: try again soon
  if (status === 401 || status === 403) return 60 * 60_000; // bad key
  if (status === 402 || status === 432 || status === 433) return 60 * 60_000; // out of credits / plan limit
  return 30_000; // 5xx, timeouts
}

/**
 * Returns { ok, provider, results }. ok=false means no provider could answer (not configured, or all failed);
 * ok=true with an empty list means the search worked but found nothing.
 */
async function search(text, { config, signal, fetchImpl = fetch } = {}) {
  const query = toQuery(text);
  const names = active(config);
  if (!names.length || !query) return { ok: false, provider: null, results: [], query };
  const ck = query.toLowerCase();
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.at < (config.searchCacheMs ?? 10 * 60_000)) return { ...hit.value, cached: true };

  const ready = names.filter((n) => (cooldown.get(n) || 0) <= Date.now());
  for (const name of ready.length ? ready : names) {
    try {
      const raw = await providers[name](query, { key: keyOf(config, name), signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)].filter(Boolean)), fetchImpl });
      const seen = new Set();
      const results = [];
      for (const r of raw) {
        if (!r.url || !/^https:\/\//i.test(r.url) || seen.has(r.url)) continue;
        seen.add(r.url);
        results.push({ title: (r.title || host(r.url)).slice(0, 120), url: r.url, snippet: r.snippet.slice(0, 400), host: host(r.url) });
        if (results.length >= 6) break;
      }
      const value = { ok: true, provider: name, results, query };
      cache.set(ck, { at: Date.now(), value });
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      return value;
    } catch (err) {
      if (signal?.aborted) throw err;
      cooldown.set(name, Date.now() + coolFor(err.status));
      console.warn(`[search] ${name} failed (${err.status || err.name || err.message}); trying the next provider`);
    }
  }
  return { ok: false, provider: null, results: [], query };
}

/** Sources shown to the learner, plus notes for the model (numbered to match the sources). */
function toSourcesAndNotes(results) {
  const sources = results.map((r) => ({ kind: 'web', title: r.title, meta: r.host, url: r.url }));
  const notes = results.map((r, i) => `[${i + 1}] ${r.title} (${r.host}): ${r.snippet}`).join('\n');
  return { sources, notes };
}

const _reset = () => {
  cooldown.clear();
  cache.clear();
};

module.exports = { search, configured, toQuery, toSourcesAndNotes, _reset };
