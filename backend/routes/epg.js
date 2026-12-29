/**
 * /api/epg: guide search, matching and the IPTV editor's matched channels.
 *
 * Split into focused submodules under routes/epg/. This file applies auth once
 * and mounts each sub-router at the root, in the original route order: paths
 * like /published-channels-with-programs must stay ahead of /:sessionId.
 */
const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware/authMiddleware');

// Apply optional auth middleware to all routes
router.use(authMiddleware);

router.use(require('./epg/general'));          // init, search, debug/stats, refresh-status, parse
router.use(require('./epg/matchedChannels'));  // matched-channels..., channel-programs
router.use(require('./epg/sessionSearch'));    // :sessionId/categories, :sessionId/search
router.use(require('./epg/published'));        // published-channels-with-programs
router.use(require('./epg/channel'));          // :sessionId (one channel's listings)
router.use(require('./epg/sessionMatches'));   // :sessionId/sources, :sessionId/match

module.exports = router;
