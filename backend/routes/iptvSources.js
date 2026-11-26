/**
 * /api/iptv: multi-IPTV source management.
 *
 * Split into focused submodules under routes/iptvSources/. This file applies
 * auth once and mounts each sub-router at the root, in the original route
 * order, so every path and middleware chain is unchanged.
 */
const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware/authMiddleware');

// Loaded in the same order as the original single file's requires.
require('../services/iptvDatabase');
require('../services/epgService');
require('../services/postgresService');
require('../services/bundledEpgService');
require('../utils/sourceHealth');
require('../services/tmdbEnrichmentService');
require('../services/streamTest');

const sourcesRouter = require('./iptvSources/sources');
const refreshRouter = require('./iptvSources/refresh');
const testStreamsRouter = require('./iptvSources/testStreams');
const { refreshAccount } = require('./iptvSources/refreshAccount');

// Apply auth middleware to all routes in this router
router.use(authMiddleware);

router.use(sourcesRouter);      // GET/POST/PUT/DELETE /sources...
router.use(refreshRouter);      // refresh-*, alternate-feeds, auto-detect-live, live-prefix
router.use(testStreamsRouter);  // POST /sources/:sourceId/test-streams

module.exports = router;
module.exports.refreshAccount = refreshAccount;
