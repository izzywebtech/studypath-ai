'use strict';
/**
 * Library search: one place that gathers evidence for a topic.
 *  - encyclopaedia, books and papers (Wikipedia, Open Library, OpenAlex) via grounding.js
 *  - live web pages, trusted learning sites first
 *  - a YouTube scout: which channels keep coming up across videos and pages
 * Everything returned is a real URL from a real result. The model is told which claims are "seen in sources"
 * and which would come from its own knowledge, so it can label them for the learner.
 * Never throws; every part degrades to an empty list.
 */
const websearchLib = require('./websearch');
const { fetchSources } = require('./grounding');

const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const lc = (t) => clean(t).toLowerCase();

/** "Learn Python - Full Course - freeCodeCamp.org" -> "freeCodeCamp.org" */
function guessChannel(title) {
  const t = clean(title).replace(/\s*-\s*YouTube\s*$/i, '');
  const m = t.match(/(?:\s[-|–—]\s|\sby\s)([^-|–—]{3,40})$/i);
  const name = m ? clean(m[1]) : '';
  if (!name || /^(full course|tutorial|for beginners|youtube)$/i.test(name)) return '';
  return name;
}

/** Counts how often each candidate channel is named in other pages' titles and snippets. */
function rankChannels(videos, pages) {
  const tally = new Map();
  for (const v of videos) {
    if (!v.channel) continue;
    const k = lc(v.channel);
    const e = tally.get(k) || { name: v.channel, videos: 0, pages: 0 };
    e.videos++;
    tally.set(k, e);
  }
  const hay = pages.map((p) => lc(`${p.title} ${p.snippet}`));
  for (const e of tally.values()) {
    const k = lc(e.name);
    e.pages = hay.filter((h) => h.includes(k)).length;
  }
  return [...tally.values()].sort((a, b) => (b.pages * 2 + b.videos) - (a.pages * 2 + a.videos)).slice(0, 5);
}

const ytSearchLink = (topic) => `https://www.youtube.com/results?search_query=${encodeURIComponent(clean(topic).slice(0, 80) + ' tutorial')}`;

async function youtubeScout(topic, { config, websearch = websearchLib, signal } = {}) {
  const empty = { videos: [], channels: [], pages: [], link: ytSearchLink(topic) };
  if (!websearch.configured(config)) return empty;
  try {
    const [vids, pages] = await Promise.all([
      websearch.search(`${topic} full course tutorial for beginners`, { config, signal, only: ['youtube.com'], max: 8 }),
      websearch.search(`best youtube channels to learn ${topic}`, { config, signal, max: 6 })
    ]);
    const videos = (vids.results || [])
      .filter((r) => /^https:\/\/(www\.)?youtube\.com\/(watch|playlist)/i.test(r.url))
      .map((r) => ({ title: r.title, url: r.url, channel: guessChannel(r.title) }));
    const pg = (pages.results || []).filter((r) => !/youtube\.com/i.test(r.url));
    return { videos, channels: rankChannels(videos, pg), pages: pg, link: ytSearchLink(topic) };
  } catch (err) {
    console.warn('[research] youtube scout failed:', err.message);
    return empty;
  }
}

/**
 * gather(topic, opts) -> { notes, sources, resources, youtube }
 *  sources:   numbered items the notes refer to (web pages + Wikipedia/Open Library/OpenAlex)
 *  resources: real links for a "go deeper" list (web + YouTube videos + the YouTube search link)
 */
async function gather(topic, { config, websearch = websearchLib, grounding = fetchSources, signal, max = 6 } = {}) {
  const q = clean(topic).slice(0, 160);
  const [web, lib, yt] = await Promise.all([
    websearch.configured(config)
      ? websearch.search(`${q} complete guide explained`, { config, signal, mode: 'learn', max }).catch(() => ({ ok: false, results: [] }))
      : { ok: false, results: [] },
    Promise.resolve(grounding(q, { contactEmail: config.contactEmail })).catch(() => []),
    youtubeScout(q, { config, websearch, signal })
  ]);
  const sn = websearch.toSourcesAndNotes(web.results || []);
  const sources = sn.sources.map((x) => ({ ...x }));
  const libItems = (Array.isArray(lib) ? lib : []).filter((x) => x && x.url).slice(0, 6);
  const libNotes = libItems.map((x, i) => `[${sources.length + i + 1}] ${x.title} (${x.kind || 'library'}${x.meta ? ', ' + x.meta : ''})`).join('\n');
  sources.push(...libItems.map((x) => ({ kind: x.kind || 'library', title: x.title, meta: x.meta || '', url: x.url })));

  const ytNotes = yt.channels.length
    ? `YouTube scout (from live search results):\n${yt.channels.map((c) => `- ${c.name}: appears on ${c.videos} video result(s) and is named on ${c.pages} web page(s)`).join('\n')}\n${yt.videos.slice(0, 5).map((v) => `- video: ${v.title} (${v.url})`).join('\n')}`
    : yt.videos.length ? `YouTube results:\n${yt.videos.slice(0, 5).map((v) => `- video: ${v.title} (${v.url})`).join('\n')}` : '';
  const notes = [sn.notes, libNotes && `Books, papers and encyclopedia:\n${libNotes}`, ytNotes].filter(Boolean).join('\n\n');

  const resources = [
    ...(web.results || []).slice(0, 4).map((r) => ({ title: r.title, url: r.url, host: r.host })),
    ...yt.videos.slice(0, 3).map((v) => ({ title: v.title, url: v.url, host: 'youtube.com' })),
    { title: `Search YouTube for "${q.slice(0, 50)}"`, url: yt.link, host: 'youtube.com' }
  ];
  const used = !!((web.results || []).length || libItems.length || yt.videos.length);
  return { notes, sources, resources, youtube: yt, used, searches: (websearch.configured(config) ? 3 : 0) };
}

/** Rules that tell the model how to use the notes and how to label what it knows. */
const RESEARCH_RULES = `When recommending channels, courses or books: use the research notes first (a channel seen in several results is stronger evidence), then add your own knowledge of well-regarded resources. Label each recommendation either "seen in the sources" or "from my own knowledge, please check it exists". Never invent a link: only link URLs listed in the notes. Fit the pick to the learner's level and give a one-line reason.`;

module.exports = { gather, youtubeScout, guessChannel, rankChannels, ytSearchLink, RESEARCH_RULES };
