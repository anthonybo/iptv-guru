/**
 * Counts what a response sends as one thing being watched. A movie or an HLS channel is many
 * requests, so it is over when nothing was sent for a while, not when a response ends.
 */
const metricsService = require('../metricsService');

const QUIET_MS = 45e3;
const watched = new Map(); // key -> { last, timer }

function countResponse(res, key, info, quietMs = QUIET_MS) {
  const write = res.write;
  res.write = function counted(chunk, ...rest) {
    if (chunk?.length) add(key, info, chunk.length, quietMs);
    return write.call(this, chunk, ...rest);
  };
}

function add(key, info, bytes, quietMs) {
  let w = watched.get(key);
  if (!w) {
    w = { last: 0 };
    watched.set(key, w);
    metricsService.trackStreamStart(key, info);
    w.timer = setInterval(() => {
      if (Date.now() - w.last < quietMs) return;
      clearInterval(w.timer);
      watched.delete(key);
      metricsService.trackStreamEnd(key, w.last);
    }, Math.min(5000, quietMs));
    w.timer.unref();
  }
  w.last = Date.now();
  metricsService.trackBandwidth(key, bytes, 0);
}

module.exports = { countResponse };
