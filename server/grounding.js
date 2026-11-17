'use strict';

/**
 * Live, free, keyless sources that ground the model's resource recommendations.
 * Every call is best-effort with a short timeout: grounding must never block a reply.
 */

const TIMEOUT_MS = 4000;

async function getJson(url, fetchImpl, headers = {}) {
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'StudyPathAI/2.0 (open-source study mentor)', ...headers },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const httpsOnly = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);

async function openLibrary(q, f) {
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=4&fields=key,title,author_name,first_publish_year`;
  const data = await getJson(url, f);
  return (data.docs || [])
    .filter((d) => d.key && d.title)
    .map((d) => ({
      kind: 'book',
      title: d.title,
      meta: [d.author_name?.[0], d.first_publish_year].filter(Boolean).join(', '),
      url: `https://openlibrary.org${d.key}`
    }));
}

async function openAlex(q, f, contactEmail) {
  const mail = contactEmail ? `&mailto=${encodeURIComponent(contactEmail)}` : '';
  const url =
    `https://api.openalex.org/works?search=${encodeURIComponent(q)}` +
    `&filter=open_access.is_oa:true&per-page=3&select=title,doi,publication_year,open_access${mail}`;
  const data = await getJson(url, f);
  return (data.results || [])
    .map((w) => ({
      kind: 'open-access paper',
      title: w.title,
      meta: w.publication_year ? String(w.publication_year) : '',
      url: httpsOnly(w.open_access?.oa_url) || httpsOnly(w.doi)
    }))
    .filter((s) => s.title && s.url);
}

async function wikipedia(q, f) {
  const url = `https://en.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(q)}&limit=2`;
  const data = await getJson(url, f);
  return (data.pages || [])
    .filter((p) => p.key && p.title)
    .map((p) => ({
      kind: 'overview',
      title: p.title,
      meta: p.description || '',
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.key)}`
    }));
}

/** Returns up to ~9 verified sources for a topic query. Never throws. */
async function fetchSources(query, { fetchImpl = fetch, contactEmail = '' } = {}) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!q) return [];
  const settled = await Promise.allSettled([
    wikipedia(q, fetchImpl),
    openLibrary(q, fetchImpl),
    openAlex(q, fetchImpl, contactEmail)
  ]);
  const out = [];
  const seen = new Set();
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const s of r.value) {
      if (seen.has(s.url)) continue;
      seen.add(s.url);
      out.push({ ...s, title: String(s.title).slice(0, 200), meta: String(s.meta || '').slice(0, 120) });
    }
  }
  return out;
}

module.exports = { fetchSources };
