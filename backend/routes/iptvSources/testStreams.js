/**
 * POST /api/iptv/sources/:sourceId/test-streams. Mounted by
 * routes/iptvSources.js (which applies authMiddleware first). Moved out
 * unchanged.
 */
const express = require('express');
const router = express.Router();
const iptvDatabaseService = require('../../services/iptvDatabase');
const { requireAuth } = require('../../middleware/authMiddleware');
const logger = require('../../config/logger');
const { classifySourceHealth } = require('../../utils/sourceHealth');
const { lookupServerLocation } = require('./serverLocation');

const streamTest = require('../../services/streamTest');
const { checkProbeTooling } = streamTest;

// ── ffprobe availability ────────────────────────────────────────────────────
// A local tooling failure must never be reported as a provider failure. A
// Homebrew x265 bump left ffmpeg 8.0_1 linked against libx265.215.dylib while
// the keg shipped .217, so ffprobe died in dyld before probing anything — and
// every source came back "0/5 passed (Connection timed out)". Sources that were
// perfectly healthy looked dead, which is the kind of wrong that gets good
// accounts deleted.
//
// So: probe the prober once, cache it, and refuse to run the test at all if the
// binary cannot start. "We can't test right now" is a far better answer than
// "all your providers are down".

/**
 * POST /api/iptv/sources/:sourceId/test-streams
 * Test stream connectivity for a source (on-demand, triggered by user)
 * Prioritizes US channels for better success rates
 */
router.post('/sources/:sourceId/test-streams', requireAuth, async (req, res) => {
    try {
        const userId = req.user.id;
        const sourceId = parseInt(req.params.sourceId);

        // Get source info
        const sources = await iptvDatabaseService.getUserSources(userId, null);
        const source = sources.find(s => s.id === sourceId);

        if (!source) {
            return res.status(404).json({
                success: false,
                error: 'Source not found'
            });
        }

        // Get channels for this source (include source metadata for URL building)
        const channelsResult = await iptvDatabaseService.pool.query(`
            SELECT channel_id, name, stream_url, group_title,
                   source_type, source_url, source_username, source_password, source_mac
            FROM iptv_channels
            WHERE source_id = $1
        `, [sourceId]);

        const channels = channelsResult.rows;

        // Refuse to test at all if the prober itself is broken. Returning 503
        // means the client shows "testing unavailable" instead of writing a
        // failing result onto a source that was never actually tested.
        const tooling = await checkProbeTooling();
        if (!tooling.ok) {
            return res.status(503).json({
                success: false,
                toolingUnavailable: true,
                error: `Stream testing unavailable — ${tooling.error}`,
                hint: 'On macOS: brew reinstall ffmpeg'
            });
        }

        if (channels.length === 0) {
            // "Try refreshing first" is the right advice for a source that has
            // simply never been ingested. It is actively misleading for an
            // expired account: the weekly cleanup drops the channel rows of
            // long-expired sources, and no amount of refreshing brings back a
            // subscription that has lapsed.
            const health = classifySourceHealth(source);
            return res.status(400).json({
                success: false,
                sourceHealth: health,
                error: health.status === 'expired'
                    ? `No channels to test — ${health.reason.toLowerCase()}, and its channel list has been cleared.`
                    : 'No channels found for this source. Try refreshing first.'
            });
        }

        // Initialize diagnostics
        const streamDiagnostics = {
            tested: 0,
            passed: 0,
            failed: 0,
            results: [],
            errorBreakdown: {
                auth: 0,
                timeout: 0,
                connection: 0,
                notFound: 0,
                noVideo: 0,
                blocked: 0,
                other: 0
            },
            serverLocation: null,
            suggestions: [],
            overallStatus: 'unknown'
        };

        // Get server location
        if (source.server_country || source.server_city) {
            streamDiagnostics.serverLocation = {
                country: source.server_country,
                city: source.server_city
            };
        } else {
            const location = await lookupServerLocation(source.url);
            if (location) {
                streamDiagnostics.serverLocation = location;
            }
        }

        const channelsToTest = streamTest.pickTestChannels(channels);

        logger.info(`Testing ${channelsToTest.length} streams for source ${sourceId} (${source.name})`);

        // Test each channel
        for (const testChannel of channelsToTest) {
            streamDiagnostics.tested++;
            const result = await streamTest.testChannel(testChannel, { sourceId: parseInt(sourceId) });
            if (result.status === 'passed') {
                streamDiagnostics.passed++;
            } else {
                streamDiagnostics.failed++;
                streamDiagnostics.errorBreakdown[result.errorType] = (streamDiagnostics.errorBreakdown[result.errorType] || 0) + 1;
            }
            streamDiagnostics.results.push(result);
        }

        // One 4K channel too, when the account lists any: it only says whether 4K
        // plays here (best picture), so it stays out of tested/passed.
        const uhdChannel = streamTest.pickUhdChannel(channels, channelsToTest);
        if (uhdChannel) {
            const uhd = await streamTest.testChannel(uhdChannel, { sourceId: parseInt(sourceId) });
            streamDiagnostics.results.push({ ...uhd, uhd: true });
        }

        // Determine overall status
        const passRate = streamDiagnostics.tested > 0 ? streamDiagnostics.passed / streamDiagnostics.tested : 0;

        if (passRate === 1) {
            streamDiagnostics.overallStatus = 'healthy';
        } else if (passRate >= 0.5) {
            streamDiagnostics.overallStatus = 'partial';
            streamDiagnostics.suggestions.push('Some channels are working. Dead channels are normal for IPTV (30-50% is common).');
        } else if (passRate > 0) {
            streamDiagnostics.overallStatus = 'degraded';
            streamDiagnostics.suggestions.push('Most channels failed. This source may have issues.');
        } else {
            streamDiagnostics.overallStatus = 'failing';
        }

        // Generate suggestions based on error patterns
        if (streamDiagnostics.failed > 0 && streamDiagnostics.errorBreakdown.auth > 0) {
            const authPercent = Math.round((streamDiagnostics.errorBreakdown.auth / streamDiagnostics.failed) * 100);
            if (authPercent >= 50) {
                streamDiagnostics.suggestions.push('Authentication errors detected. Possible causes:');
                streamDiagnostics.suggestions.push('• Your IP may be geo-blocked - try using a VPN');
                if (streamDiagnostics.serverLocation?.city || streamDiagnostics.serverLocation?.country) {
                    streamDiagnostics.suggestions.push(`• Suggested VPN location: ${streamDiagnostics.serverLocation.city || streamDiagnostics.serverLocation.country}`);
                }
                streamDiagnostics.suggestions.push('• Check for concurrent connection limits');
                streamDiagnostics.suggestions.push('• Verify subscription is active');
            }
        }

        if (streamDiagnostics.errorBreakdown.blocked > streamDiagnostics.tested * 0.5) {
            streamDiagnostics.suggestions.push('Provider rejected stream requests (HTTP 444). The account authenticates but the server refuses to stream to this IP — usually anti-leech, an IP/device lock, or a geo-block. The same rejection happens on real playback. Try a VPN matching the provider region, or contact the provider.');
        }

        if (streamDiagnostics.errorBreakdown.timeout > streamDiagnostics.tested * 0.5) {
            streamDiagnostics.suggestions.push('Many timeout errors. Server may be slow or overloaded.');
        }

        if (streamDiagnostics.errorBreakdown.connection > streamDiagnostics.tested * 0.5) {
            streamDiagnostics.suggestions.push('Connection errors. Server may be down or blocked by ISP.');
        }

        logger.info(`Stream test complete for source ${sourceId}: ${streamDiagnostics.passed}/${streamDiagnostics.tested} passed (${streamDiagnostics.overallStatus})`);

        // Kept on the server so Top accounts can rank on it (it used to live only in the browser).
        try {
            await require('../../services/topAccountsService').recordStreamTest(sourceId, {
                results: streamDiagnostics.results, passed: streamDiagnostics.passed, tested: streamDiagnostics.tested, origin: 'test',
            });
        } catch (e) {
            logger.warn(`[StreamTest] could not keep source ${sourceId}'s result: ${e.message}`);
        }

        res.json({
            success: true,
            diagnostics: streamDiagnostics
        });
    } catch (error) {
        // A prober that died mid-run is still our problem, not the provider's.
        if (error.isToolingFailure) {
            logger.error(`[StreamTest] aborted — ffprobe unusable: ${error.message}`);
            return res.status(503).json({
                success: false,
                toolingUnavailable: true,
                error: `Stream testing unavailable — ${error.message}`,
                hint: 'On macOS: brew reinstall ffmpeg'
            });
        }
        logger.error(`Error testing streams: ${error.message}`);
        res.status(500).json({
            success: false,
            error: error.message || 'Failed to test streams'
        });
    }
});

module.exports = router;
