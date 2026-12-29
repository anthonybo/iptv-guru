const logger = require('../../../config/logger');

/** Opens the NDJSON answer. `client.gone` turns true, and `abortCtl` fires, when the caller hangs up. */
function openProgress(req, res) {
  // Stream progress back as NDJSON (same pattern as auto-fill) so the
  // error modal in the player can show "Tested X of Y" in real time
  // instead of a static "Finding alternative..." with no indication
  // anything is actually happening.
  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const writeLine = (obj) => {
    if (res.writableEnded || res.destroyed) return false;
    res.write(JSON.stringify(obj) + '\n');
    if (typeof res.flush === 'function') res.flush();
    return true;
  };

  const client = { gone: false };
  const abortCtl = new AbortController();
  // Listen on BOTH req and res 'close' — the events fire at slightly
  // different points in the lifecycle and which one wins depends on
  // whether headers have been sent. Express's recommendation is to
  // listen on res because it's reliable post-headers; we listen on
  // both to be safe (also catches `req.aborted` for older Node).
  const onClose = (origin) => {
    if (client.gone) return;
    client.gone = true;
    logger.info(`[Find Alternative] Client disconnected (${origin}) — aborting in-flight ffprobes`);
    if (!abortCtl.signal.aborted) abortCtl.abort();
  };
  req.on('close', () => onClose('req-close'));
  req.on('aborted', () => onClose('req-aborted'));
  res.on('close', () => onClose('res-close'));

  return { writeLine, client, abortCtl };
}

module.exports = { openProgress };
