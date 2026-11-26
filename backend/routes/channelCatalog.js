const express = require('express');
const { authMiddleware, requireAuth } = require('../middleware/authMiddleware');
const logger = require('../utils/logger');
const catalog = require('../services/channelCatalogService');

const router = express.Router();

const fail = (res, e, what) => {
    if (e.code === '57014') {
        return res.status(503).json({ error: `${what} took too long`, message: 'Too many channels match to answer in time. Search or pick a category to narrow it.', code: 'CATALOG_TIMEOUT' });
    }
    logger.warn(`[channel-catalog] ${what}: ${e.message}`);
    return res.status(500).json({ error: `${what} failed`, message: e.message });
};

// The Channels page's faceted table: one page of account copies.
router.get('/', authMiddleware, requireAuth, async (req, res) => {
    try {
        res.json(await catalog.listCopies(req.user.id, catalog.parseFilters(req.query)));
    } catch (e) {
        fail(res, e, 'Loading channels');
    }
});

// Counts for the Category, Account, Guide ID and Feed health filters.
router.get('/facets', authMiddleware, requireAuth, async (req, res) => {
    try {
        res.json(await catalog.facets(req.user.id, catalog.parseFilters(req.query)));
    } catch (e) {
        fail(res, e, 'Counting filters');
    }
});

// Test account copies with the IPTV page's stream test. Answers as
// newline-delimited JSON: a {result} line per copy as it finishes, then {done}.
router.post('/test', authMiddleware, requireAuth, async (req, res) => {
    const copies = Array.isArray(req.body?.copies) ? req.body.copies : [];
    if (!copies.length) return res.status(400).json({ error: 'no channels to test' });
    const ctrl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctrl.abort(); });
    res.status(200).set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' });
    res.flushHeaders();
    const write = (o) => { if (!res.writableEnded && !ctrl.signal.aborted) res.write(`${JSON.stringify(o)}\n`); };
    try {
        const { tested } = await catalog.testCopies(req.user.id, copies, { signal: ctrl.signal, onResult: (result) => write({ result }) });
        if (!res.writableEnded) res.end(`${JSON.stringify({ done: true, tested })}\n`);
    } catch (e) {
        // ffprobe missing or broken: our problem, not the feeds'.
        logger.warn(`[channel-catalog] test stopped: ${e.message}`);
        if (!res.writableEnded) res.end(`${JSON.stringify({ error: e.isToolingFailure ? `The stream tester can't run: ${e.message}` : e.message })}\n`);
    }
});

module.exports = router;
