/**
 * /api/iptv refresh endpoints (account info, bundled EPG, VOD), alternate
 * feeds, and the auto-detect-live / live-prefix toggles. Mounted by
 * routes/iptvSources.js (which applies authMiddleware first). Moved out
 * unchanged.
 */
const express = require('express');
const router = express.Router();
const iptvDatabaseService = require('../../services/iptvDatabase');
const { requireAuth } = require('../../middleware/authMiddleware');
const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const bundledEpgService = require('../../services/bundledEpgService');
const { refreshAccount } = require('./refreshAccount');

/**
 * POST /api/iptv/sources/:sourceId/refresh-account-info
 * Re-fetch channels and account information from Xtream API or Stalker portal
 */
router.post('/sources/:sourceId/refresh-account-info', requireAuth, async (req, res) => {
    const sourceId = parseInt(req.params.sourceId);

    // Track client disconnects so a Cancel button on the frontend can
    // short-circuit work that's still queued. We can't interrupt an
    // in-flight `INSERT` mid-statement from here (Postgres owns that),
    // but we CAN skip subsequent batches by checking the flag and
    // bailing early. We listen on multiple sources because Vite's
    // dev proxy isn't reliable about propagating the close — req
    // 'close' alone wasn't firing in practice, so we layer res
    // 'close', req 'aborted', and a polling fallback on req.destroyed
    // / res.destroyed in case the events don't fire at all.
    let clientGone = false;
    const markClientGone = (source) => {
        if (clientGone) return;
        clientGone = true;
        logger.info(`[REFRESH] Source ${sourceId}: client disconnect detected via ${source} — will short-circuit remaining work`);
    };
    req.on('close',   () => markClientGone('req.close'));
    req.on('aborted', () => markClientGone('req.aborted'));
    res.on('close',   () => markClientGone('res.close'));
    // Polling fallback — fires every 500ms while the request is in
    // flight and checks if either end of the socket has been
    // destroyed. Required because http-proxy-middleware (what Vite
    // uses) doesn't always propagate the client's TCP close as a
    // synthetic 'close' event on the proxied request, but the
    // underlying socket DOES get destroyed.
    //
    // 2026-05-27: removed `req.destroyed` from this check. It was
    // firing as TRUE within the first poll interval on otherwise-
    // healthy connections — observed flagging "client disconnect"
    // within the same second a refresh STARTED, even when the user
    // hadn't touched the page. Root cause looks like a Node/Express
    // detail where req.destroyed flips early for piped requests
    // that haven't yet emitted 'aborted'. The result was a refresh
    // that completed the fetch but then short-circuited the save
    // and silently never sent a response — frontend waited 5
    // minutes for its own timeout. The explicit req.close /
    // req.aborted / res.close listeners are reliable enough on
    // their own; we only poll on the response side now where the
    // signal is "Express has already finished writing" — which is
    // never true while a refresh is in flight.
    const closeWatcher = setInterval(() => {
        if (clientGone) return;
        if (res.destroyed || res.writableEnded) {
            markClientGone(res.destroyed ? 'res.destroyed' : 'res.writableEnded');
        }
    }, 500);
    const stopCloseWatcher = () => clearInterval(closeWatcher);
    res.on('finish', stopCloseWatcher);
    res.on('close',  stopCloseWatcher);

    const skipVod = req.query.skipVod === '1' || req.query.skipVod === 'true';
    const r = await refreshAccount(req.user.id, sourceId, { skipVod, isCancelled: () => clientGone });
    // The socket may be gone (Vite/StrictMode disconnects): the DB is updated
    // either way, and the page reads the result from getUserSources().
    if (!res.writableEnded && !res.headersSent) {
        try { res.status(r.status).json(r.body); } catch (e) {
            logger.debug(`[REFRESH] Source ${sourceId}: response send failed (socket closed): ${e.message}`);
        }
    }
});

/**
 * GET /api/iptv/alternate-feeds
 * Get alternate feeds for a channel across user's sources
 * Query params: channelName (required), epgChannelId (optional)
 */
router.get('/alternate-feeds', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const { channelName, epgChannelId } = req.query;

        if (!channelName) {
            return res.status(400).json({
                success: false,
                error: 'channelName query parameter is required'
            });
        }

        const feeds = await iptvDatabaseService.getAlternateFeeds(
            userId,
            channelName,
            epgChannelId || null
        );

        res.json({
            success: true,
            feeds,
            count: feeds.length
        });
    } catch (error) {
        logger.error(`Error fetching alternate feeds: ${error.message}`);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch alternate feeds'
        });
    }
});

/**
 * POST /api/iptv/sources/refresh-all-bundled-epg
 *
 * Bulk-ingest bundled EPG for every IPTV source the caller owns
 * that doesn't already have one (or, with force=true, all of them).
 * Returns immediately and runs ingest in the background — the
 * iptv_sources.bundled_epg_status column is the source of truth
 * the UI polls for per-row progress.
 *
 * Used by the "Refresh All Bundled EPGs" button to populate the
 * feature for users who refreshed channels before the bundled-EPG
 * code shipped (so they have 64 sources with bundled_epg_status =
 * null and don't want to re-fetch 30k+ channels just to trigger
 * ingest).
 *
 * Concurrency is intentionally low (3) because each ingest:
 *   - hits a different provider's xmltv.php (cross-provider parallel
 *     is fine — no shared upstream rate limit)
 *   - writes into the partitioned epg_programs table (per-partition
 *     locks, so cross-source DB writes don't contend)
 *   - holds a Postgres connection for the duration of the COPY
 *     stream (pool max is 20; keep room for the rest of the app)
 *
 * Returns the queued count immediately so the UI can show "queued
 * 42 sources for bundled-EPG refresh".
 */
router.post('/sources/refresh-all-bundled-epg', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const force = req.body && req.body.force === true;

        const sourcesRes = await postgresService.query(
            `SELECT id, type, bundled_epg_status FROM iptv_sources
              WHERE user_id = $1
                AND type IN ('xtream', 'm3u')
              ORDER BY id`,
            [userId]
        );
        // Without force: skip sources already 'ok' or currently
        // 'pending'. Failed and no_url get retried — the user
        // explicitly asked for bulk refresh, presumably to clear
        // earlier failures.
        const queued = force
            ? sourcesRes.rows
            : sourcesRes.rows.filter((s) =>
                s.bundled_epg_status !== 'ok' && s.bundled_epg_status !== 'pending'
            );

        // Respond synchronously so the UI gets the queue count.
        // Ingest runs in the background.
        res.json({
            success: true,
            queued: queued.length,
            total: sourcesRes.rows.length,
            skipped: sourcesRes.rows.length - queued.length
        });

        // Drain the queue with bounded concurrency. Self-invoking
        // worker loop pattern — N workers pull from the queue until
        // empty. Logs each result so the user can grep for progress.
        const CONCURRENCY = 3;
        const queue = queued.slice();
        let completed = 0;
        const worker = async (workerId) => {
            while (queue.length > 0) {
                const next = queue.shift();
                if (!next) break;
                logger.debug(`[bulk-bundled-epg] worker ${workerId} starting source ${next.id} (${completed + 1}/${queued.length})`);
                try {
                    const r = await bundledEpgService.ingestBundledEpgForSource(next.id, { force });
                    completed++;
                    logger.info(
                        `[bulk-bundled-epg] source ${next.id} → ${r?.success ? 'ok' : (r?.reason || 'failed')}` +
                        (r?.channelCount != null ? ` (${r.channelCount} ch, ${r.programCount} prog)` : '')
                    );
                } catch (e) {
                    completed++;
                    logger.warn(`[bulk-bundled-epg] source ${next.id} threw: ${e.message}`);
                }
            }
            logger.debug(`[bulk-bundled-epg] worker ${workerId} drained`);
        };
        const workers = Array.from({ length: CONCURRENCY }, (_, i) => worker(i + 1));
        // Detached — we don't await. The response already went out.
        Promise.all(workers).then(() => {
            logger.info(`[bulk-bundled-epg] all done — ${completed}/${queued.length} sources processed`);
        });
    } catch (err) {
        logger.error(`[refresh-all-bundled-epg] failed: ${err.message}`);
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/iptv/sources/:sourceId/refresh-bundled-epg
 *
 * Manually trigger a bundled-EPG ingest for one IPTV source. Same
 * pipeline that runs automatically after refresh-account-info, just
 * exposed as a standalone endpoint so the UI can offer a "refresh
 * EPG only" button (the user doesn't want to re-fetch 50k channels
 * just to get a fresh program guide).
 *
 * Synchronous — response holds until ingest finishes (or fails) so
 * the UI can render the new counts immediately. Typical run: 5-90s
 * depending on EPG size. force=true re-runs discovery (bypasses the
 * cached `bundled_epg_url`).
 */
/**
 * POST /api/iptv/sources/:sourceId/refresh-vod
 *   ?kind=movies | series | all  (default: all)
 *
 * Refreshes ONLY the VOD catalog for one source — no channels, no
 * EPG. Used by the per-kind bulk buttons on the My-IPTVs page.
 *
 *   "Refresh ALL Movies"   → iterates every source with kind=movies
 *   "Refresh ALL TV Series"→ iterates every source with kind=series
 *
 * `/refresh-account-info` already handles channels-only via skipVod=1.
 * Combine the three for "Refresh ALL".
 */
router.post('/sources/:sourceId/refresh-vod', requireAuth, async (req, res) => {
  const sourceId = parseInt(req.params.sourceId, 10);
  if (!Number.isFinite(sourceId)) {
    return res.status(400).json({ success: false, error: 'Invalid sourceId' });
  }
  const userId = req.user.id;
  const kindParam = String(req.query.kind || 'all').toLowerCase();
  const wantMovies = kindParam === 'all' || kindParam === 'movies';
  const wantSeries = kindParam === 'all' || kindParam === 'series';
  if (!wantMovies && !wantSeries) {
    return res.status(400).json({ success: false, error: 'kind must be movies, series, or all' });
  }

  try {
    const sourcesRes = await postgresService.query(
      `SELECT id, type, url, username, password, mac_address
       FROM iptv_sources WHERE id = $1 AND user_id = $2`,
      [sourceId, userId]
    );
    const source = sourcesRes.rows[0];
    if (!source) return res.status(404).json({ success: false, error: 'Source not found' });
    if (source.type !== 'xtream' && source.type !== 'stalker') {
      return res.json({ success: true, skipped: true, reason: `VOD not supported for source type ${source.type}` });
    }

    const vodIngestService = require('../../services/vodIngestService');
    const summary = await vodIngestService.ingestVodForSource(source, {
      movies: wantMovies,
      series: wantSeries
    });
    return res.json({ success: true, summary, kind: kindParam });
  } catch (err) {
    logger.error(`[refresh-vod] source ${sourceId} failed: ${err.message}`);
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/sources/:sourceId/refresh-bundled-epg', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const sourceId = parseInt(req.params.sourceId);
        const force = req.body && req.body.force === true;

        // Auth: confirm the source belongs to the caller.
        const ownedRes = await postgresService.query(
            'SELECT 1 FROM iptv_sources WHERE id = $1 AND user_id = $2',
            [sourceId, userId]
        );
        if (ownedRes.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Source not found' });
        }

        const result = await bundledEpgService.ingestBundledEpgForSource(sourceId, { force });
        const statusRow = await postgresService.query(
            `SELECT bundled_epg_url, bundled_epg_status, bundled_epg_error,
                    bundled_epg_channel_count, bundled_epg_program_count, bundled_epg_last_refreshed
               FROM iptv_sources WHERE id = $1`,
            [sourceId]
        );
        return res.json({
            success: !!(result && result.success),
            result,
            status: statusRow.rows[0] || null
        });
    } catch (err) {
        logger.error(`[refresh-bundled-epg] source ${req.params.sourceId} failed: ${err.message}`);
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * PATCH /api/iptv/sources/:sourceId/auto-detect-live
 * Update auto-detect live setting for a source
 */
router.patch('/sources/:sourceId/auto-detect-live', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const sourceId = parseInt(req.params.sourceId);
        const { autoDetectLive } = req.body;

        if (typeof autoDetectLive !== 'boolean') {
            return res.status(400).json({
                success: false,
                error: 'autoDetectLive must be a boolean'
            });
        }

        await iptvDatabaseService.updateSourceAutoDetectLive(userId, sourceId, autoDetectLive);

        res.json({
            success: true,
            message: `Auto-detect live ${autoDetectLive ? 'enabled' : 'disabled'} for source`
        });
    } catch (error) {
        logger.error(`Error updating source auto-detect live: ${error.message}`);
        res.status(500).json({
            success: false,
            error: error.message || 'Failed to update auto-detect live setting'
        });
    }
});

/**
 * PATCH /api/iptv/channels/:channelId/live-prefix
 * Update live prefix setting for a channel
 */
router.patch('/channels/:channelId/live-prefix', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const channelId = req.params.channelId;
        const { enableLivePrefix } = req.body;

        if (typeof enableLivePrefix !== 'boolean') {
            return res.status(400).json({
                success: false,
                error: 'enableLivePrefix must be a boolean'
            });
        }

        // Update channel live prefix in PostgreSQL
        await postgresService.query(`
            UPDATE iptv_channels
            SET enable_live_prefix = $1
            WHERE channel_id = $2
            AND source_id IN (
                SELECT id FROM iptv_sources WHERE user_id = $3
            )
        `, [enableLivePrefix, channelId, userId]);

        res.json({
            success: true,
            message: `Live prefix ${enableLivePrefix ? 'enabled' : 'disabled'} for channel`
        });
    } catch (error) {
        logger.error(`Error updating channel live prefix: ${error.message}`);
        res.status(500).json({
            success: false,
            error: error.message || 'Failed to update live prefix setting'
        });
    }
});

module.exports = router;
