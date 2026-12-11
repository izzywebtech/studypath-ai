'use strict';
// Reads a web page a learner pasted into the chat. The danger is "server-side request forgery": a link that points the
// server at its own network (localhost, cloud metadata, private addresses). Every address is checked before connecting,
// on every redirect, at the moment of connection (so DNS tricks cannot swap it afterwards).

const dns = require('node:dns');
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');

const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 4;
const MAX_TEXT = 14_000;
const cache = new Map();

const blocked = new net.BlockList();
for (const [a, p] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['64:ff9b::', 96], ['100::', 64]]) blocked.addSubnet(a, p, 'ipv6');

/** True when the address is private, local, reserved or otherwise not a normal public internet address. */
function isBlockedIp(ip) {
  const v = net.isIP(ip);
  if (!v) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isBlockedIp(mapped[1]);
  return blocked.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}

/** DNS lookup that refuses to return a non-public address. Used for the actual connection. */
function safeLookup(hostname, options, cb) {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || list.some((a) => isBlockedIp(a.address))) return cb(Object.assign(new Error('blocked address'), { code: 'EBLOCKED' }));
    if (options && options.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

/** Returns a URL object if the address is safe to request at all, otherwise null. */
function checkUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  if (u.username || u.password) return null;
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  if (port !== '80' && port !== '443') return null;
  const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || !h.includes('.') && !net.isIP(h)) return null;
  if (net.isIP(h) && isBlockedIp(h)) return null;
  return u;
}

function request(u, { lookup = safeLookup, signal } = {}) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, {
      method: 'GET',
      lookup,
      timeout: TIMEOUT_MS,
      signal,
      headers: { 'User-Agent': 'StudyPathBot/1.0 (+https://studypath.izzywebtech.com)', Accept: 'text/html,text/plain,application/xhtml+xml,application/json;q=0.8', 'Accept-Encoding': 'identity', 'Accept-Language': 'en' }
    }, (res) => resolve(res));
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })));
    req.on('error', reject);
    req.end();
  });
}

async function readBody(res) {
  const chunks = [];
  let size = 0;
  for await (const c of res) {
    size += c.length;
    if (size > MAX_BYTES) {
      res.destroy();
      break;
    }
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', copy: '©' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') {
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  }
  return ENT[e.toLowerCase()] ?? m;
});

/** Turns an HTML page into readable text (title + main content). Not a full parser, which is fine for reading. */
function htmlToText(html) {
  const title = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || (/property=["']og:title["'][^>]*content=["']([^"']+)/i.exec(html) || [])[1] || '').replace(/\s+/g, ' ').trim();
  let body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template|iframe|form|nav|footer|header|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  const main = /<(main|article)\b[^>]*>([\s\S]*)<\/\1>/i.exec(body);
  if (main && main[2].length > 400) body = main[2];
  body = body.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/pre|\/blockquote|\/section)\b[^>]*>/gi, '\n').replace(/<li\b[^>]*>/gi, '\n- ').replace(/<[^>]+>/g, ' ');
  const text = decode(body).replace(/[ \t\f\v ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { title, text };
}

/** Reads one public page. Never throws: returns { ok:false, reason } when it cannot. */
async function fetchPage(raw, { signal, lookup } = {}) {
  const first = checkUrl(raw);
  if (!first) return { ok: false, url: raw, reason: 'That address cannot be opened here (only normal public web pages are allowed).' };
  const key = first.href;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  try {
    let u = first;
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const res = await request(u, { signal, lookup });
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = checkUrl(new URL(res.headers.location, u).href);
        if (!next) return { ok: false, url: raw, reason: 'The link redirects somewhere that cannot be opened here.' };
        u = next;
        continue;
      }
      if (res.statusCode !== 200) {
        res.resume();
        return { ok: false, url: raw, reason: `The site answered with status ${res.statusCode}.` };
      }
      const type = String(res.headers['content-type'] || '').toLowerCase();
      if (!/^(text\/|application\/(xhtml\+xml|json))/.test(type)) {
        res.resume();
        return { ok: false, url: raw, reason: 'That link is not a text page (for example a PDF, image or video), so I could not read it.' };
      }
      const body = await readBody(res);
      const page = /html/.test(type) ? htmlToText(body) : { title: '', text: body.replace(/\s+\n/g, '\n').trim() };
      const value = {
        ok: true,
        url: raw,
        finalUrl: u.href,
        host: u.hostname.replace(/^www\./, ''),
        title: (page.title || u.hostname).slice(0, 140),
        text: page.text.slice(0, MAX_TEXT),
        thin: page.text.length < 250
      };
      cache.set(key, { at: Date.now(), value });
      if (cache.size > 100) cache.delete(cache.keys().next().value);
      return value;
    }
    return { ok: false, url: raw, reason: 'The link redirected too many times.' };
  } catch (err) {
    if (signal?.aborted) throw err;
    const why = err.code === 'EBLOCKED' ? 'That address cannot be opened here (only normal public web pages are allowed).' : err.code === 'ETIMEOUT' || err.name === 'AbortError' ? 'The page took too long to answer.' : 'The page could not be reached.';
    return { ok: false, url: raw, reason: why };
  }
}

/** Up to three links from a message (the closing punctuation is not part of the link). */
function extractUrls(text, max = 3) {
  const out = [];
  for (const m of String(text).matchAll(/https?:\/\/[^\s<>"'`)\]]+/gi)) {
    const u = m[0].replace(/[.,;:!?]+$/, '');
    if (!out.includes(u)) out.push(u);
    if (out.length >= max) break;
  }
  return out;
}

const _reset = () => cache.clear();

module.exports = { fetchPage, extractUrls, checkUrl, isBlockedIp, htmlToText, safeLookup, _reset };
