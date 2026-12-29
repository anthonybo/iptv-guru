// The provider's end of a proxied live stream: hang up when the player goes, and when no
// video has come for a while.
//
// Destroying a node-fetch body only drops our copy of it; the connection to the provider
// stays open and keeps using one of the account's 1-2 streams. Only aborting the request
// closes it.
const fetch = require('node-fetch');

const LIVE_IDLE_MS = Number(process.env.STREAM_IDLE_MS) || 90 * 1000;
const XTREAM_IDLE_MS = Number(process.env.STREAM_IDLE_MS) || 5 * 60 * 1000;

/** fetch() that is aborted when the player's response closes, for any reason. */
function fetchForPlayer(url, options, res) {
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  if (res.destroyed) controller.abort();
  return fetch(url, { ...options, signal: controller.signal });
}

/**
 * Close the player's connection after `ms` without any data, so it can reconnect instead of
 * showing a frozen picture. The clock restarts on every chunk: a stream that is playing is
 * never cut. (It used to be one timer for the whole stream, which froze it at 90 s.)
 */
function closeWhenIdle(passThrough, res, ms, onIdle) {
  const timer = setTimeout(() => {
    onIdle();
    passThrough.destroy();
    res.destroy();
  }, ms);
  passThrough.on('data', () => timer.refresh());
  const stop = () => clearTimeout(timer);
  passThrough.on('close', stop);
  passThrough.on('end', stop);
  res.on('close', stop);
}

module.exports = { fetchForPlayer, closeWhenIdle, LIVE_IDLE_MS, XTREAM_IDLE_MS };
