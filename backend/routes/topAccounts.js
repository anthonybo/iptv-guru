const express = require('express');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const logger = require('../utils/logger');
const top = require('../services/topAccountsService');
const verifier = require('../services/topAccountsVerifier');

const router = express.Router();

// My IPTV Sources' Top accounts dock: the best n, one per server by default.
router.get('/', authMiddleware, requireAuth, async (req, res) => {
    try {
        const n = Math.max(1, Math.min(50, parseInt(req.query.n, 10) || 5));
        const spread = req.query.spread !== '0';
        // Only verified accounts are listed; the verifier tests whoever would
        // make the list in the background (the dock polls while it runs).
        const verifying = verifier.ensure(req.user.id, n);
        res.json({ ...(await top.topAccounts(req.user.id, { n, spread, verifiedOnly: true })), verifying });
    } catch (e) {
        logger.warn(`[top-accounts] ${e.message}`);
        res.status(500).json({ error: 'Ranking accounts failed', message: e.message });
    }
});

// Stream tests from the browser (what it stored before tests were kept on the
// server) or Bulk Add's account check. Body: { origin, tests: { [sourceId]: {...} } }
router.post('/tests', authMiddleware, requireAuth, express.json({ limit: '2mb' }), async (req, res) => {
    try {
        const origin = req.body?.origin === 'check' ? 'check' : 'browser';
        res.json(await top.importTests(req.user.id, req.body?.tests || {}, origin));
    } catch (e) {
        logger.warn(`[top-accounts] import: ${e.message}`);
        res.status(500).json({ error: 'Saving stream tests failed', message: e.message });
    }
});

module.exports = router;
