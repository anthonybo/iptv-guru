const fetch = require('node-fetch');
const logger = require('../config/logger');

/**
 * Sends a provider's file to the browser and, when the provider goes silent or drops the
 * connection part-way, reconnects at the byte it stopped at (2026-12-23). The browser sees one
 * unbroken response, so the movie plays on from its buffer instead of freezing.
 *
 * Seen on lordstreams and proxpanel: a movie sends for one to three minutes, then nothing,
 * with the connection left open. A new request for the rest usually works.
 *
 * Only when the byte position is known (a Content-Length, and a provider that answers the
 * new request with 206 for exactly that byte). Otherwise, or after MAX_FAILS reconnects in a
 * row that brought nothing, the response is cut so the player moves to another copy.
 */
// 10 s: the player switches early on its own; this frees a dead provider connection fast.
const IDLE_MS = Number(process.env.VOD_UPSTREAM_IDLE_MS) || 10 * 1000;
const RESUME_MS = IDLE_MS / 2; // silence before reconnecting
const MAX_FAILS = 3;

/** The bytes this response covers: { start, end, total }, or null when unknown. */
function spanOf(upstream) {
  const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(upstream.headers.get('content-range') || '');
  if (upstream.status === 206) return m ? { start: +m[1], end: +m[2], total: m[3] } : null;
  const len = Number(upstream.headers.get('content-length'));
  return upstream.status === 200 && len > 0 && !upstream.headers.get('content-encoding')
    ? { start: 0, end: len - 1, total: String(len) } : null;
}

// hangUp: the AbortController of the first request. Destroying a node-fetch body leaves the
// provider's connection open, and accounts allow only 1-2; aborting closes it.
function relay(req, res, upstream, url, firstHeaders, hangUp) {
  const { 'if-none-match': _n, 'if-modified-since': _m, range: _r, ...headers } = firstHeaders;
  const span = spanOf(upstream);
  let body = null;
  let line = null; // the AbortController of the connection in use
  let sent = 0;
  let lastData = Date.now();
  let fails = 0;
  let connecting = null; // AbortController of a reconnect under way
  let done = false;
  let waiting = null; // dropped while the browser wasn't reading (paused): reconnect when it reads again

  const drop = () => {
    if (!body) return;
    const old = body;
    body = null;
    old.unpipe(res);
    old.on('error', () => { /* already replaced */ });
    line.abort();
    old.destroy();
  };
  const finish = () => {
    if (done) return;
    done = true;
    clearInterval(timer);
    connecting?.abort();
    drop();
  };
  const cut = (why) => {
    if (done) return;
    logger.warn(`[VOD proxy] ${why}; ending the response so the player can switch copies`);
    finish();
    res.destroy();
  };
  const complete = () => span && sent >= span.end - span.start + 1;

  const lost = (why) => {
    if (res.writableNeedDrain && !complete()) { drop(); waiting = why; } else reconnect(why);
  };

  const attach = (stream, ctl) => {
    body = stream;
    line = ctl;
    lastData = Date.now();
    stream.on('data', (c) => { sent += c.length; lastData = Date.now(); fails = 0; });
    stream.on('end', () => {
      if (stream !== body || done) return;
      if (!span || complete()) { finish(); res.end(); } else lost('upstream ended early');
    });
    stream.on('error', (e) => { if (stream === body && !done) lost(`upstream dropped (${e.code || e.type || 'error'})`); });
    stream.pipe(res, { end: false });
  };

  async function reconnect(why) {
    if (done || connecting) return;
    if (complete()) { finish(); res.end(); return; }
    if (!span) { cut(why); return; }
    if (fails >= MAX_FAILS) { cut(`upstream stayed silent through ${fails} reconnects`); return; }
    fails += 1;
    drop(); // first: a one-connection account refuses a second one
    const from = span.start + sent;
    const ctl = new AbortController();
    connecting = ctl;
    const limit = setTimeout(() => ctl.abort(), IDLE_MS);
    let next = null;
    try {
      const r = await fetch(url, { headers: { ...headers, Range: `bytes=${from}-${span.end}` }, redirect: 'follow', signal: ctl.signal });
      const got = spanOf(r);
      if (r.status === 206 && got && got.start === from && (got.total === span.total || got.total === '*' || span.total === '*')) next = r.body;
      else { r.body.on('error', () => {}); ctl.abort(); }
    } catch (_e) { /* refused or too slow: counted in fails */ }
    clearTimeout(limit);
    connecting = null;
    if (done) { if (next) { next.on('error', () => {}); ctl.abort(); } return; }
    if (next) {
      logger.info(`[VOD proxy] ${why}; reconnected at byte ${from}`);
      attach(next, ctl);
    } else {
      // The silence timer tries again, or gives up.
      lastData = Date.now();
    }
  }

  // Backpressure (the browser has enough buffered and stops reading) is not silence: then
  // writableNeedDrain is true and nothing counts.
  const timer = setInterval(() => {
    if (connecting) return;
    if (res.writableNeedDrain) { lastData = Date.now(); return; }
    if (waiting) { const why = waiting; waiting = null; reconnect(why); return; }
    const quiet = Date.now() - lastData;
    if (span ? quiet >= RESUME_MS : quiet >= IDLE_MS) reconnect(`upstream sent nothing for ${Math.round(quiet / 1000)}s`);
  }, Math.min(1000, RESUME_MS));

  req.on('aborted', finish);
  res.on('close', finish);
  attach(upstream.body, hangUp);
}

module.exports = { relay, spanOf };
