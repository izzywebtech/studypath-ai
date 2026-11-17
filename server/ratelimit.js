'use strict';

/** Tiny in-memory sliding-window limiter. Good enough for a single-process deployment. */
class RateLimiter {
  constructor() {
    this.hits = new Map();
    this.timer = setInterval(() => this.sweep(), 60_000);
    this.timer.unref();
  }

  /** Returns true if the call is allowed. */
  allow(key, max, windowMs) {
    const now = Date.now();
    const arr = (this.hits.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(key, arr);
    return true;
  }

  sweep() {
    const cutoff = Date.now() - 3600_000;
    for (const [k, arr] of this.hits) {
      if (!arr.length || arr[arr.length - 1] < cutoff) this.hits.delete(k);
    }
  }
}

module.exports = { RateLimiter };
