'use strict';
const crypto = require('node:crypto');

// No 0/O/1/I/L so IDs are easy to read out loud or copy from a printout.
const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

function chunk(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return s;
}

/** e.g. SP-7K2M9-XQ4RT (30^10 possibilities) */
function newCertId() {
  return `SP-${chunk(5)}-${chunk(5)}`;
}

const CERT_ID_RE = /^SP-[A-Z0-9]{5}-[A-Z0-9]{5}$/;

module.exports = { newCertId, CERT_ID_RE };
