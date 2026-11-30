'use strict';
// Validates pictures a learner attaches. The browser has already redrawn them as JPEG (which strips hidden data);
// here we trust nothing: check the real bytes, the size and the count. Images are used for one reply and never stored.

const MAX_IMAGES = 3;
const MAX_BYTES = 1_500_000;

function sniff(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/** Returns [{mime, data}] (data = base64). Throws Error with a user-facing message. */
function validateImages(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error('Images must be a list');
  if (input.length > MAX_IMAGES) throw new Error(`You can attach up to ${MAX_IMAGES} pictures at a time`);
  const out = [];
  for (const it of input) {
    const b64 = typeof it?.data === 'string' ? it.data.replace(/^data:[^,]*,/, '') : '';
    if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error('One of the pictures could not be read');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length > MAX_BYTES) throw new Error('A picture is too large. Try a smaller one.');
    const mime = sniff(buf);
    if (!mime) throw new Error('Only JPEG, PNG or WebP pictures are supported');
    out.push({ mime, data: buf.toString('base64') });
  }
  return out;
}

module.exports = { validateImages, sniff, MAX_IMAGES, MAX_BYTES };
