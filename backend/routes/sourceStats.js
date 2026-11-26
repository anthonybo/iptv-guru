const express = require('express');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const logger = require('../utils/logger');
const contentStats = require('../services/contentStats');
const top = require('../services/topAccountsService');

const router = express.Router();

// My IPTV Sources map view: what each account carries, and its Top accounts
// score (only accounts verified this week have one), for the "Smart" sizing.
router.get('/', authMiddleware, requireAuth, async (req, res) => {
    try {
        const [stats, accounts] = await Promise.all([contentStats.forUser(req.user.id), top.loadAccounts(req.user.id)]);
        const ranked = top.rank(accounts, { n: 100000, spread: false, verifiedOnly: true }).top;
        const scores = Object.fromEntries(ranked.map((a) => [a.id, a.score]));
        res.json({
            stats: stats.map((s) => ({
                id: s.id, counted: !!s.computed_at, channels: s.channels || 0, hdChannels: s.hd_channels || 0, uhdChannels: s.uhd_channels || 0,
                movies: s.movies || 0, series: s.series || 0, uhdMovies: s.uhd_movies || 0, uhdSeries: s.uhd_series || 0, score: scores[s.id] ?? null,
            })),
        });
    } catch (e) {
        logger.warn(`[source-stats] ${e.message}`);
        res.status(500).json({ error: 'Loading account stats failed', message: e.message });
    }
});

module.exports = router;
