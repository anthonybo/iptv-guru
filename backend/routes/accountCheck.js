const express = require('express');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const { checkAccount } = require('../services/accountCheckService');

const router = express.Router();
const PARTS = new Set(['info', 'channels', 'stream']);

// Bulk add's "Check accounts": a read-only look at one account (status,
// expiry, connections, channel count, one test stream) before it is added. Saves nothing.
router.post('/check-account', authMiddleware, requireAuth, async (req, res) => {
  const { type, server, username, password, mac, part, streamPick } = req.body || {};
  if (!server || (type === 'stalker' ? !mac : !(username && password))) {
    return res.status(400).json({ ok: false, error: 'server and credentials are required' });
  }
  // Stop work for a browser that has moved on (Clear, re-parse, closed modal).
  const ctrl = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ctrl.abort(); });
  // The stream test takes 10-40 s per account. With `progress`, answer as
  // newline-delimited JSON: a {progress} line as each channel finishes, then
  // {result}, so the page can show it moving.
  const streaming = part === 'stream' && req.body.progress === true;
  if (streaming) {
    res.status(200).set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' });
    res.flushHeaders();
  }
  const onProgress = streaming
    ? (p) => { if (!res.writableEnded && !ctrl.signal.aborted) res.write(`${JSON.stringify({ progress: p })}\n`); }
    : undefined;
  const result = await checkAccount(
    { type: type === 'stalker' ? 'stalker' : 'xtream', server, username, password, mac, streamPick },
    ctrl.signal,
    { part: PARTS.has(part) ? part : 'info', onProgress },
  );
  if (ctrl.signal.aborted) return;
  if (streaming) res.end(`${JSON.stringify({ result })}\n`);
  else res.json(result);
});

module.exports = router;
