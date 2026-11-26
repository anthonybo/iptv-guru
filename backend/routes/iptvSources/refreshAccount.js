/**
 * refreshAccount: re-fetch one source's channels and account info and save
 * them. Used by the refresh-account-info route and services/sourceRefreshJobs.js
 * (through routes/iptvSources.js's .refreshAccount export). Moved out of
 * routes/iptvSources.js unchanged.
 */
const iptvDatabaseService = require('../../services/iptvDatabase');
const epgService = require('../../services/epgService');
const logger = require('../../config/logger');
const bundledEpgService = require('../../services/bundledEpgService');
const { lookupServerLocation } = require('./serverLocation');

/**
 * Helper function to update refresh status to error in database
 * Called on all failure paths to ensure consistent error tracking
 */
async function updateRefreshStatusError(sourceId, errorMessage, refreshStartTime) {
    try {
        const refreshDuration = Date.now() - refreshStartTime;
        await iptvDatabaseService.pool.query(`
            UPDATE iptv_sources
            SET last_refresh_status = 'error',
                last_refresh_error = $1,
                last_refresh_attempt = CURRENT_TIMESTAMP,
                last_refresh_duration_ms = $3,
                failure_count = COALESCE(failure_count, 0) + 1,
                last_failure_time = CURRENT_TIMESTAMP
            WHERE id = $2
        `, [errorMessage, sourceId, refreshDuration]);
    } catch (updateError) {
        logger.error(`Failed to update refresh status: ${updateError.message}`);
    }
}

/**
 * Re-fetch one source's channels and account information (Xtream API or
 * Stalker portal) and save them. Shared by the refresh-account-info route and
 * the server-side refresh job (services/sourceRefreshJobs.js), so a refresh
 * behaves the same whichever started it. Returns { status, body }: the HTTP
 * status and JSON the route sends.
 *
 * skipVod: don't start the VOD ingest (the job runs it itself, awaited).
 * isCancelled: checked between channel-save batches.
 */
async function refreshAccount(userId, sourceId, { skipVod = false, isCancelled = () => false } = {}) {
    const refreshStartTime = Date.now();
    const reply = (status, body) => ({ status, body });
    try {
        // Get source details from database
        const sources = await iptvDatabaseService.getUserIPTVSources(userId);
        const source = sources.find(s => s.id === sourceId);

        // Was 3 INFO lines per refresh, one of which dumped the entire
        // source row — credentials included — as pretty-printed JSON.
        // Collapsed to a single debug line (enable LOG_LEVEL=debug to see).
        logger.debug(`[REFRESH] Source ${sourceId}: lookup ${source ? 'found' : 'NOT FOUND'} among ${sources.length} user sources`);

        if (!source) {
            // Source not found - can't update DB status since we don't know if it exists
            return reply(404, {
                success: false,
                error: 'Source not found'
            });
        }

        // NOTE: we intentionally do NOT delete the cache file before
        // fetching anymore. The previous behaviour ("delete cache so
        // we always get fresh data") was self-defeating when the
        // upstream is rate-limited: we'd blow away the only data we
        // had, then fail the fetch, leaving the row in an error
        // state. loadXtreamEPG now uses `forceRefresh: true` to skip
        // the cache on the way IN, and falls back to the cache file
        // on the way OUT when the upstream returns 403/429. Old
        // cache contents are overwritten on a successful fetch.

        // Check source type and validate credentials
        logger.debug(`[REFRESH] Source ${sourceId}: type=${source.type} url=${source.url}`);

        if (source.type === 'xtream') {
            if (!source.url || !source.username || !source.password) {
                const errorMsg = 'Xtream source missing required credentials';
                logger.warn(`[REFRESH] Source ${sourceId}: ${errorMsg}`);
                await updateRefreshStatusError(sourceId, errorMsg, refreshStartTime);
                return reply(400, {
                    success: false,
                    error: errorMsg
                });
            }
        } else if (source.type === 'stalker') {
            // Check both mac_address and mac columns (PostgreSQL has both)
            const macAddress = source.mac_address || source.mac;
            if (!source.url || !macAddress) {
                const errorMsg = 'Stalker source missing required credentials (URL or MAC address)';
                logger.warn(`[REFRESH] Source ${sourceId}: ${errorMsg}`);
                await updateRefreshStatusError(sourceId, errorMsg, refreshStartTime);
                return reply(400, {
                    success: false,
                    error: errorMsg
                });
            }
            // Normalize to mac_address for consistency
            if (!source.mac_address && source.mac) {
                source.mac_address = source.mac;
            }
        } else {
            const errorMsg = `Unsupported source type: ${source.type}. Can only refresh Xtream or Stalker sources`;
            logger.warn(`[REFRESH] Source ${sourceId}: ${errorMsg}`);
            await updateRefreshStatusError(sourceId, errorMsg, refreshStartTime);
            return reply(400, {
                success: false,
                error: errorMsg
            });
        }

        logger.info(`Refreshing channels and account info for ${source.type} source ${sourceId}`);

        let channelsResult;
        let accountInfo;
        let categories;

        if (source.type === 'xtream') {
            // 1. Fetch fresh channels from Xtream API (force refresh to bypass cache).
            // Pipe the service's onProgress callback into our logger so
            // the log stream shows "still working — fetching, parsing,
            // streaming N rows…" instead of going silent for minutes.
            // The user reported "I don't see backend logs doing anything";
            // this fixes that.
            logger.info(`[REFRESH] Source ${sourceId}: step 1/3 — fetching channels from Xtream API`);
            const xtreamStartedAt = Date.now();
            channelsResult = await epgService.loadXtreamEPG(
                source.url,
                source.username,
                source.password,
                {
                    onProgress: (progress) => {
                        // Skip 'error'-stage progress: the SAME failure is
                        // logged once, authoritatively, in the outer catch.
                        // Logging it here too double-printed every provider
                        // error (one INFO line + one ERROR line) — the wall
                        // of red that made a healthy "refresh all" look like
                        // a total meltdown.
                        if (progress && progress.message && progress.stage !== 'error') {
                            logger.info(`[REFRESH] Source ${sourceId}: ${progress.message}`);
                        }
                    },
                    maxChannelsToProcess: 0, // No limit
                    forceRefresh: true // Force fresh fetch from API, bypass cache
                }
            );
            logger.info(
                `[REFRESH] Source ${sourceId}: fetched ${channelsResult.channels?.length || 0} channels in ${Date.now() - xtreamStartedAt}ms`
            );

            if (!channelsResult.success || !channelsResult.channels) {
                // Preserve loadXtreamEPG's detailed error verbatim so
                // the outer catch can pattern-match for "403" /
                // "Forbidden" / "429" and route the rate-limit case
                // to the soft-fail path. The previous generic
                // re-throw ("Failed to fetch channels from Xtream
                // API") hid those keywords and caused every 403
                // refresh to land in the hard-error branch + bump
                // failure_count → red dot.
                throw new Error(
                    channelsResult.error || 'Failed to fetch channels from Xtream API'
                );
            }

            // 2. Fetch fresh account info — only when we got fresh
            // channel data, not when we fell back to the cache.
            // Calling player_api.php right after a 403 just hits the
            // same rate-limit wall and turns a clean cache fallback
            // into another failure.
            if (channelsResult.staleFallback) {
                logger.warn(
                    `[REFRESH] Source ${sourceId}: upstream rate-limited, used cached channels (${channelsResult.channels.length}). ` +
                    `Skipping account-info fetch.`
                );
                accountInfo = {}; // leave existing account fields untouched downstream
            } else {
                accountInfo = await epgService.fetchXtreamAccountInfo(
                    source.url,
                    source.username,
                    source.password
                );
            }
        } else if (source.type === 'stalker') {
            // 1. Fetch fresh channels from Stalker portal
            const stalkerService = require('../../services/stalkerService');
            const stalkerResult = await stalkerService.loadStalkerEPG(
                source.url,
                source.mac_address,
                {
                    onProgress: (progress) => {
                        logger.info(`Stalker refresh progress: ${progress.message}`);
                    }
                }
            );

            if (!stalkerResult.success || !stalkerResult.channels) {
                throw new Error(stalkerResult.error || 'Failed to fetch channels from Stalker portal');
            }

            channelsResult = stalkerResult;
            accountInfo = stalkerResult.accountInfo;
            categories = stalkerResult.categories;
        }

        // Per-source diagnostics at debug level — the headline "fetched N
        // channels" is already logged above, and dumping a full sample
        // channel object as pretty JSON spammed the console every refresh.
        if (channelsResult.channels.length > 0) {
            const channelsWithGroups = channelsResult.channels.filter(ch => (ch.group || ch.groupTitle) && (ch.group || ch.groupTitle) !== 'Uncategorized').length;
            logger.debug(`[REFRESH] Source ${sourceId}: ${channelsResult.channels.length} channels received, ${channelsWithGroups} with groups`);
        }

        // 3. Update source with account info (this will also delete old channels)
        const sourceInfo = {
            user_id: userId,
            name: source.name,
            url: source.url,
            type: source.type,
            ...accountInfo
        };

        // Add type-specific credentials
        if (source.type === 'xtream') {
            sourceInfo.username = source.username;
            sourceInfo.password = source.password;
        } else if (source.type === 'stalker') {
            sourceInfo.mac_address = source.mac_address;
        }

        // Stale-fallback path: the upstream provider rate-limited us
        // and loadXtreamEPG returned cached channels. The DB already
        // has these channels (the cache was written when they were
        // first fetched). Skip the DB writes — re-inserting unchanged
        // data is wasted work and would briefly empty the channels
        // table for this source under the existing DELETE+INSERT
        // pattern. Stamp the source as rate_limited so the UI can
        // show "Provider throttling, try again in a few minutes"
        // instead of a red error dot.
        if (channelsResult && channelsResult.staleFallback) {
            const refreshDuration = Date.now() - refreshStartTime;
            await iptvDatabaseService.pool.query(`
                UPDATE iptv_sources
                SET last_refresh_status = 'rate_limited',
                    last_refresh_error = $1,
                    last_refresh_attempt = CURRENT_TIMESTAMP,
                    last_refresh_duration_ms = $2
                WHERE id = $3
            `, [
                `Provider rate-limited (${channelsResult.rateLimitedError || '403'}). Using cached channels.`,
                refreshDuration,
                sourceId,
            ]);

            const updatedSourcesRL = await iptvDatabaseService.getUserSources(userId, null);
            const refreshedSourceRL = updatedSourcesRL.find(s => s.id === parseInt(sourceId));

            logger.info(
                `[REFRESH] Source ${sourceId}: marked rate_limited, kept ${channelsResult.channels.length} cached channels`
            );

            return reply(200, {
                success: true,
                rateLimited: true,
                message: 'Provider is rate-limiting; using cached channels. Try refreshing again in a few minutes.',
                channelCount: channelsResult.channels.length,
                source: refreshedSourceRL,
            });
        }

        await iptvDatabaseService.saveSource(sourceInfo);
        logger.debug(`[REFRESH] Source ${sourceId}: updated with fresh account info`);

        // 4. Generate categories from channels (if not already provided by Stalker)
        if (!categories) {
            const categoryMap = channelsResult.channels.reduce((acc, ch) => {
                const groupTitle = ch.groupTitle || ch.group || 'Uncategorized';
                acc[groupTitle] = (acc[groupTitle] || 0) + 1;
                return acc;
            }, {});

            // (Was a full pretty-printed dump of all ~107 category→count
            // pairs — 100+ console lines per refresh. The count is logged
            // once below; the full map is debug-only.)
            logger.debug(`[REFRESH] Source ${sourceId}: category breakdown ${JSON.stringify(categoryMap)}`);

            categories = Object.entries(categoryMap)
                .map(([name, count]) => ({
                    id: name,
                    name,
                    count
                }))
                .sort((a, b) => a.name.localeCompare(b.name));
        }

        await iptvDatabaseService.saveCategories(sourceId, categories);
        logger.debug(`[REFRESH] Source ${sourceId}: saved ${categories.length} categories`);

        // 5. Transform and save channels
        const groupTitle = ch => ch.groupTitle || ch.group || 'Uncategorized';
        const dbChannels = channelsResult.channels
            .filter(ch => ch.name && ch.name.trim() !== '') // Filter out channels with null/empty names
            .map(ch => ({
                id: ch.id || ch.name,
                name: ch.name,
                logo: ch.logo || '',
                url: ch.url,
                group_title: groupTitle(ch),
                category: groupTitle(ch),
                tvg_id: ch.epgChannelId || '',
                tvg_name: ch.name,
                source_type: source.type,
                source_username: source.username || null,
                source_password: source.password || null,
                source_url: source.url,
                source_mac: source.mac_address || null
            }));

        const filteredCount = channelsResult.channels.length - dbChannels.length;
        if (filteredCount > 0) {
            logger.warn(`Filtered out ${filteredCount} channels with null/empty names`);
        }

        // Detached work — keep going even if the client socket has
        // already closed. Dev-mode Vite/StrictMode + the http-proxy
        // middleware sporadically drop the socket while the backend
        // is still mid-fetch; previously we honoured that disconnect
        // and aborted, which left the user staring at a frozen
        // spinner because the work was killed seconds after start.
        // The new behavior: log the disconnect for diagnostics, but
        // finish the save anyway. The frontend reads the result by
        // polling getUserSources() after the click — that path is
        // resilient to a dropped socket.
        if (isCancelled()) {
            logger.warn(
                `[REFRESH] Source ${sourceId}: client disconnected during refresh — saveChannels will short-circuit between batches`
            );
        }
        logger.info(`[REFRESH] Source ${sourceId}: step 3/3 — saving ${dbChannels.length} channels to DB`);
        const saveStartedAt = Date.now();
        // Respect cancellation: when the user clicks Cancel on the
        // refresh-all pill, the frontend AbortControllers fire, the
        // req 'close' event fires on the server, clientGone flips
        // true, and saveChannels stops between batches. Without this,
        // pressing Cancel left the channel-save phase running to
        // completion (often 30+ s per source) while holding DB
        // connections — saturating the pool and causing TV Series /
        // Movies page loads to time out with "timeout exceeded when
        // trying to connect".
        //
        // Previously this was hard-coded to `() => false` because an
        // older bug let mid-fetch disconnects orphan the refresh state.
        // That bug is fixed elsewhere (the refresh route already
        // continues PAST disconnects during the fetch phase via the
        // logic above) — only the SAVE phase is cancellable, and only
        // between batches so we never leave a half-written batch.
        const saveResult = await iptvDatabaseService.saveChannels(
            sourceId,
            dbChannels,
            { isCancelled },
        );
        if (saveResult && saveResult.cancelled) {
            logger.info(`[REFRESH] Source ${sourceId}: cancelled mid-saveChannels after ${saveResult.saved}/${dbChannels.length}`);
            // Try to send a clear cancellation response so the
            // frontend doesn't sit for its own axios timeout
            // (was making the user wait ~5 minutes per cancelled
            // refresh). If the socket really is gone, this write
            // no-ops harmlessly.
            return reply(499, {
                success: false,
                cancelled: true,
                savedCount: saveResult.saved,
                totalCount: dbChannels.length,
                message: 'Refresh cancelled — partial save discarded by transaction rollback.'
            });
        }
        logger.debug(
            `[REFRESH] Source ${sourceId}: saved ${dbChannels.length} channels in ${Date.now() - saveStartedAt}ms`
        );

        // Lookup server location if not already set
        let locationUpdate = '';
        let locationParams = [];
        if (!source.server_country && source.url) {
            const location = await lookupServerLocation(source.url);
            if (location) {
                locationUpdate = ', server_country = $3, server_city = $4';
                locationParams = [location.country, location.city];
                logger.info(`Found server location for source ${sourceId}: ${location.city}, ${location.country}`);
            }
        }

        // Update refresh status to success and reset failure count
        const refreshDuration = Date.now() - refreshStartTime;
        await iptvDatabaseService.pool.query(`
            UPDATE iptv_sources
            SET last_refresh_status = 'success',
                last_refresh_error = NULL,
                last_refresh_attempt = CURRENT_TIMESTAMP,
                last_successful_refresh = CURRENT_TIMESTAMP,
                last_refresh_duration_ms = $2,
                failure_count = 0
                ${locationUpdate}
            WHERE id = $1
        `, [sourceId, refreshDuration, ...locationParams]);

        // Get the updated source with channel count
        const updatedSource = await iptvDatabaseService.getUserSources(userId, null);
        const refreshedSource = updatedSource.find(s => s.id === parseInt(sourceId));

        // ── VOD catalog ingest (Xtream + Stalker) ──────────────────
        // VOD is ALWAYS fire-and-forget now. Per-source ingest takes
        // 30s–3min and movies+series run in parallel internally (see
        // vodIngestService); inlining the await on the response path
        // made the refresh feel "frozen" for the whole VOD duration
        // even though channels were already saved seconds earlier.
        //
        // The response goes out as soon as channels land. VOD spawns
        // detached and writes results to the same DB the catalog
        // pages already poll — when the user opens Movies / TV Series
        // the new entries are there. The `?skipVod=1` query param is
        // retained for backward compat but now functionally identical
        // to no-skipVod (both background the VOD ingest); the only
        // difference is the response's `vodInProgress` flag below.
        let vodInProgress = false;
        if (!channelsResult?.staleFallback && (source.type === 'xtream' || source.type === 'stalker')) {
            if (skipVod) {
                logger.info(`[REFRESH] Source ${sourceId}: VOD ingest skipped (skipVod=1)`);
            } else {
                // Detached background promise — no await. Errors are
                // logged inside ingestVodForSource itself.
                const vodIngestService = require('../../services/vodIngestService');
                vodInProgress = true;
                Promise.resolve().then(() => vodIngestService.ingestVodForSource({
                    id: parseInt(sourceId),
                    type: source.type,
                    url: source.url,
                    username: source.username,
                    password: source.password,
                    mac_address: source.mac_address || source.mac
                })).catch((vodErr) => {
                    logger.warn(`[REFRESH] Source ${sourceId}: background VOD ingest failed: ${vodErr.message}`);
                });
                logger.info(`[REFRESH] Source ${sourceId}: VOD ingest spawned in background`);
            }
        }
        const vodSummary = null; // No longer awaited; surface progress via vodInProgress.

        // If the socket already died (Vite/StrictMode disconnect), the
        // DB write is the user's only signal that the refresh completed
        // — log the final outcome so it's visible in the log stream,
        // then try to respond. Express will silently no-op the write
        // when the response is detached.
        logger.info(
            `[REFRESH] Source ${sourceId}: channels saved — ${dbChannels.length} channels, ${categories.length} categories` +
            (vodInProgress ? ' · VOD ingest running in background' : '') +
            (isCancelled() ? ' (client had disconnected; DB updated regardless)' : '')
        );
        const result = reply(200, {
            success: true,
            message: vodInProgress
                ? 'Channels refreshed · VOD updating in the background'
                : 'Channels and account information refreshed successfully',
            channelCount: dbChannels.length,
            categoryCount: categories.length,
            accountInfo,
            source: refreshedSource,
            vod: null,
            vodInProgress
        });

        // ─── Bundled-EPG ingest (post-035) ────────────────────────
        // Fire-and-forget AFTER the response is sent. The user
        // doesn't wait extra 30-90s for the EPG download — the
        // refresh appears to complete as fast as before. Status +
        // counts land on iptv_sources.bundled_epg_* columns; the
        // UI polls those for the badge. Failures are logged + tag
        // the source row 'failed' but never propagate as a refresh
        // error (the channels saved fine, that's the user-visible
        // success state). Skipped entirely for sources without
        // credentials or types we don't auto-discover (e.g. stalker).
        //
        // IMPORTANT: do NOT gate on clientGone. The channel save
        // committed; the bundled EPG ingest runs entirely
        // server-side and is valuable independent of whether the
        // user is still watching the page. Previously gating on
        // !clientGone meant a "Refresh All" loop where the user
        // navigated away halfway through left every subsequent
        // source with null bundled_epg_status — exactly the bug
        // visible in the iptv_sources table after a real refresh-
        // all run.
        if (source.type === 'xtream' || source.type === 'm3u') {
            // Don't await — promise runs in the background.
            bundledEpgService
                .ingestBundledEpgForSource(sourceId, { force: false, skipIfFreshMs: 6 * 60 * 60 * 1000 })
                .then((r) => {
                    if (r && r.success) {
                        logger.info(
                            `[REFRESH] Source ${sourceId}: bundled-EPG ingest ok — ` +
                            `${r.channelCount} channels, ${r.programCount} programs in ${Math.round((r.duration || 0) / 1000)}s`
                        );
                    } else {
                        logger.info(
                            `[REFRESH] Source ${sourceId}: bundled-EPG skipped (reason=${r?.reason || 'unknown'})`
                        );
                    }
                })
                .catch((err) => {
                    logger.warn(`[REFRESH] Source ${sourceId}: bundled-EPG ingest threw: ${err.message}`);
                });
        }
        return result;
    } catch (error) {
        // An upstream provider failing (timeout, ECONNREFUSED, HTTP 5xx,
        // HTTP 451 legal block) is the third party's problem, not a server
        // error — log it ONCE at WARN so a dead provider in a "refresh all"
        // doesn't fill the console (and error-*.log) with red. The DB row
        // still records status='error' via updateRefreshStatusError below,
        // which is what actually drives the UI health dot.
        logger.warn(`[REFRESH] Source ${sourceId}: refresh failed — ${error.message}`);

        // Treat 403/429/Forbidden as a transient upstream rate-limit,
        // NOT a real account/credential failure:
        //   - mark last_refresh_status = 'rate_limited' (not 'error')
        //   - do NOT bump failure_count (the >=3 rule drives the red dot;
        //     a Cloudflare bot wall shouldn't mark a perfectly valid
        //     account as failed)
        //   - leave existing channels in the DB untouched (we never
        //     reached the saveChannels step, so they're already intact)
        //   - return HTTP 200 with rateLimited:true so the frontend can
        //     surface a softer "wait a few minutes" message instead of
        //     a red error toast
        // Bulk-added providers behind Cloudflare regularly hit this
        // burst-throttle window; without this branch the row goes red
        // permanently even though the underlying data is fine.
        const looksRateLimited = /403|429|forbidden|rate.?limit/i.test(error.message || '');
        if (looksRateLimited) {
            const refreshDuration = Date.now() - refreshStartTime;
            try {
                await iptvDatabaseService.pool.query(`
                    UPDATE iptv_sources
                    SET last_refresh_status = 'rate_limited',
                        last_refresh_error = $1,
                        last_refresh_attempt = CURRENT_TIMESTAMP,
                        last_refresh_duration_ms = $2
                    WHERE id = $3
                `, [error.message, refreshDuration, sourceId]);
            } catch (updateErr) {
                logger.warn(`Failed to write rate_limited status: ${updateErr.message}`);
            }

            return reply(200, {
                success: true,
                rateLimited: true,
                message: 'Provider is currently rate-limiting us (Cloudflare). Existing channels are unchanged. Try again in a few minutes.',
                originalError: error.message,
            });
        }

        // Other errors: real failure, bump the counter.
        await updateRefreshStatusError(sourceId, error.message, refreshStartTime);

        return reply(500, {
            success: false,
            error: 'Failed to refresh source data: ' + error.message
        });
    }
}

module.exports = { refreshAccount, updateRefreshStatusError };
