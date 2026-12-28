const express = require('express');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const logger = require('../utils/logger');
const contentStats = require('../services/contentStats');
const top = require('../services/topAccountsService');

const router = express.Router();

const known = (s) => {
    const countable = s.type === 'xtream' && s.last_refresh_status === 'success';
    // A count that failed (vodCounts.js retries it a day later) isn't waiting either: null, so the map stops asking.
    const k = (yes) => (yes ? true : countable && !s.vod_count_error ? false : null);
    return { moviesCounted: k(s.movies_known), seriesCounted: k(s.series_known), vodCounted: k(s.movies_known && s.series_known) };
};

// My IPTV Sources map view: what each account carries, and its Top accounts
// score (only accounts verified this week have one), for the "Smart" sizing.
router.get('/', authMiddleware, requireAuth, async (req, res) => {
    try {
        const [stats, accounts] = await Promise.all([contentStats.forUser(req.user.id), top.loadAccountsCached(req.user.id)]);
        const ranked = top.rank(accounts, { n: 100000, spread: false, verifiedOnly: true }).top;
        const scores = Object.fromEntries(ranked.map((a) => [a.id, a.score]));
        res.json({
            stats: stats.map((s) => ({
                id: s.id, counted: !!s.computed_at, channels: s.channels || 0, hdChannels: s.hd_channels || 0, uhdChannels: s.uhd_channels || 0,
                movies: s.movies || 0, series: s.series || 0, uhdMovies: s.uhd_movies || 0, uhdSeries: s.uhd_series || 0, score: scores[s.id] ?? null,
                // Movies, shows, both: true when known (stored, or counted by vodCounts.js), false while
                // waiting to be counted (a 0 then is not a real 0), null when they won't be: the
                // account isn't working, or is a Stalker portal (vodCounts.js counts Xtream only).
                ...known(s),
            })),
        });
    } catch (e) {
        logger.warn(`[source-stats] ${e.message}`);
        res.status(500).json({ error: 'Loading account stats failed', message: e.message });
    }
});

module.exports = router;
module.exports.known = known; // tests
