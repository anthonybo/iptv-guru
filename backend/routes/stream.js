/**
 * Live streaming, mounted at both /api/stream and /stream. The handlers and the
 * state they share (throttle, circuit breaker, active streams, cast sessions)
 * live in ./stream/; each piece of state is one module, so both mounts see the same.
 *
 * ORDER MATTERS: Express takes the first match. /:sessionId/:channelId comes
 * before the rest, so /resilient/status must come ahead of it; /resilient/:sessionId/:channelId
 * must stay ahead of the three-segment cast routes, and /diagnostics ahead of
 * /:sessionId.
 */
const express = require('express');
const router = express.Router();
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const streamLive = require('./stream/live');
const streamXtreamSession = require('./stream/xtreamSession');
const streamResilient = require('./stream/resilient');
const { getResilientStatus, getDiagnostics } = require('./stream/diagnostics');
const { sseHeaders, openSessionEvents } = require('./stream/sessionEvents');
const { serveCastPlaylist, serveCastSegment } = require('./stream/cast');

// Their stream keys name sessions, so only for someone signed in. Here and not in signInRules.js:
// the streams process answers these itself.
router.get('/resilient/status', authMiddleware, requireAuth, getResilientStatus);
router.get('/:sessionId/:channelId', authMiddleware, streamLive);
router.get('/xtream/:sessionId/:type/:id', streamXtreamSession);
router.get('/resilient/:sessionId/:channelId', authMiddleware, streamResilient);
router.get('/diagnostics', authMiddleware, requireAuth, getDiagnostics);
router.get('/:sessionId', sseHeaders, openSessionEvents);
router.get('/:sessionId/:channelId/hls.m3u8', authMiddleware, serveCastPlaylist);
router.get('/:sessionId/:channelId/:segment', authMiddleware, serveCastSegment);

module.exports = router;
