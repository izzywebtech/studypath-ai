'use strict';
// Verifies a Google Sign-In ID token (RS256 JWT) with Google's public keys. No dependencies.
const crypto = require('node:crypto');

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
let cache = { keys: null, at: 0 };

async function getKeys(fetchImpl) {
  if (cache.keys && Date.now() - cache.at < 3600_000) return cache.keys;
  const res = await fetchImpl(CERTS_URL);
  if (!res.ok) throw new Error('Could not load Google keys');
  cache = { keys: (await res.json()).keys || [], at: Date.now() };
  return cache.keys;
}

const b64 = (s) => Buffer.from(s, 'base64url');

async function verifyGoogleIdToken(token, clientId, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (!clientId) throw new Error('Google sign-in is not configured');
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  let header, payload;
  try {
    header = JSON.parse(b64(parts[0]).toString());
    payload = JSON.parse(b64(parts[1]).toString());
  } catch {
    throw new Error('Malformed token');
  }
  if (header.alg !== 'RS256') throw new Error('Unsupported algorithm');
  const jwk = (await getKeys(fetchImpl)).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Unknown signing key');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), b64(parts[2]));
  if (!ok) throw new Error('Bad signature');
  if (!ISSUERS.has(payload.iss)) throw new Error('Wrong issuer');
  if (payload.aud !== clientId) throw new Error('Wrong audience');
  if (!payload.exp || payload.exp * 1000 < now) throw new Error('Token expired');
  if (!payload.sub || !payload.email || payload.email_verified !== true) throw new Error('Email not verified');
  const picture = /^https:\/\/lh\d\.googleusercontent\.com\//.test(payload.picture || '') ? String(payload.picture).slice(0, 300) : '';
  return { sub: String(payload.sub), email: String(payload.email).toLowerCase(), name: String(payload.name || payload.email.split('@')[0]), picture };
}

const resetCache = () => { cache = { keys: null, at: 0 }; };

module.exports = { verifyGoogleIdToken, resetCache };
