/**
 * Contracts of the modules split up on 2026-11-25 (no file over 700 lines).
 * The split moved code without changing behaviour; these pin what other code
 * relies on, so a later move can't silently drop an export or a route:
 *  - each split service's exported names (and its _test hooks),
 *  - each split router's routes: method, path and order (Express order matters).
 * Checked against the pre-split versions when written. If you change one on
 * purpose, update the list here in the same change.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });

const { test, after } = require('node:test');
const assert = require('node:assert');

const EXPORTS = {
    "./services/postgresService": [
        "pool",
        "query",
        "transaction",
        "healthCheck",
        "close",
        "waitForReady",
        "prewarmHotTables",
        "withHeavyWork",
        "SAVE_LOCK",
        "SEARCH_ROWS_LOCK",
        "CHANNEL_NAME_MAX_BYTES",
        "addChannelNames",
        "savesInFlight",
        "markSourceSaveFailed",
        "flagUnloadedSources",
        "createUser",
        "getUserByEmail",
        "getUserByUsername",
        "getUserById",
        "updateLastLogin",
        "saveSource",
        "getUserSources",
        "deleteSource",
        "lookupServerLocation",
        "saveChannels",
        "replaceChannelGroups",
        "getChannelsForSession",
        "queryWithTimeout",
        "recountSourceCategories",
        "getChannelById",
        "getAlternateFeeds",
        "ensureChannelsPartition",
        "dropChannelsPartition",
        "saveEpgMatch",
        "getMatchedChannels",
        "deleteEpgMatch",
        "saveCredential",
        "getCredentialByUsername",
        "updateCredentialLastUsed",
        "saveUserEpgSource",
        "getUserEpgSources"
    ],
    "./services/detailedProgressService": [
        "processWithDetailedUpdates",
        "_test"
    ],
    "./services/detailedProgressService#_test": [
        "processChannels"
    ],
    "./services/breakingEvents": [
        "getBreakingEvents",
        "getPersistedBreakingEvents",
        "synthesizeEvents",
        "startMatchWarmer",
        "_collectHotThreads"
    ],
    "./services/tmdbEnrichmentService": [
        "_test",
        "start",
        "runTick",
        "isConfigured",
        "cleanProviderTitle",
        "normTitle",
        "pickBestImdbHit",
        "enrichMovieStreamId",
        "enrichSeriesSourceId",
        "fetchCinemetaSeriesEpisodes",
        "pause",
        "isPaused"
    ],
    "./services/tmdbEnrichmentService#_test": [
        "sameTitleKeys",
        "linkSameTitle",
        "markFailed",
        "cleanProviderTitle",
        "upsertCanonicalMovie",
        "upsertCanonicalSeries",
        "lastsForRow"
    ],
    "./services/vodCatalogService": [
        "getStatus",
        "cancelBuild",
        "refresh",
        "refreshMovies",
        "refreshSeries",
        "refreshInBackground",
        "scheduleRefresh",
        "_test",
        "cancelScheduledRefresh",
        "getMeta",
        "getGenres",
        "isStale",
        "ensureFresh",
        "reclaimAbandonedRefresh",
        "STALE_MS"
    ],
    "./services/vodCatalogService#_test": [
        "affectedKeys",
        "buildRefreshSql",
        "isStale",
        "refreshInBackground",
        "queued"
    ],
    "./services/epgService": [
        "parseEPG",
        "loadAllExternalEPGs",
        "loadXtreamEPG",
        "fetchXtreamAccountInfo",
        "loadSingleEpgSource",
        "getEpgSummary",
        "createTestEpgSource",
        "searchEpg"
    ],
    "./services/cacheService": [
        "isCacheValid",
        "readCache",
        "writeCache",
        "writeChunkedCache",
        "readChunkedCache",
        "readEpgSourcesCache",
        "loadEpgSourcesWithProgress",
        "getChannelsCachePath",
        "getEpgSourcesCachePath",
        "sanitizeFilename",
        "getCacheRemainingHours",
        "readJsonFromFile",
        "isValidCacheStructure"
    ],
    "./services/epgDatabaseService": [
        "init",
        "ensureProgramsPartition",
        "dropProgramsPartition",
        "isProgramsPartitioned",
        "saveSource",
        "saveChannel",
        "saveProgram",
        "saveChannels",
        "savePrograms",
        "getSources",
        "getChannelsBySourceId",
        "getAllChannels",
        "getChannelById",
        "getProgramsByChannelId",
        "getChannelCount",
        "getProgramCount",
        "searchChannels",
        "getStats",
        "truncateAllEpgData",
        "clearSourceData",
        "clearAllData",
        "optimizeForBulkLoad",
        "restoreAfterBulkLoad",
        "dropIndexes",
        "recreateIndexes",
        "updateSourceStats",
        "getChannelIdsBySource"
    ],
    "./services/xmltvParser": [
        "parseSinglePass",
        "parseSinglePassStreaming",
        "parseXMLTVTimestamp"
    ],
    "./utils/epgStreamParser": [
        "parseEpgStream",
        "downloadAndParseEpg"
    ]
};

const ROUTES = {
    "./routes/load": [
        "POST /",
        "GET /channels/:sessionId"
    ],
    "./routes/iptvSources": [
        "USE authMiddleware",
        "GET /sources",
        "POST /sources/:sourceId/activate",
        "PUT /sources/:sourceId/priority",
        "PUT /sources/:sourceId/nickname",
        "PUT /sources/:sourceId/credentials",
        "PUT /sources/reorder",
        "DELETE /sources/:sourceId",
        "POST /sources/:sourceId/refresh-account-info",
        "GET /alternate-feeds",
        "POST /sources/refresh-all-bundled-epg",
        "POST /sources/:sourceId/refresh-vod",
        "POST /sources/:sourceId/refresh-bundled-epg",
        "PATCH /sources/:sourceId/auto-detect-live",
        "PATCH /channels/:channelId/live-prefix",
        "POST /sources/:sourceId/test-streams"
    ],
    "./routes/vod": [
        "USE authMiddleware",
        "GET /catalog/status",
        "POST /catalog/:kind/cancel",
        "GET /genres",
        "GET /categories",
        "GET /movies",
        "GET /series",
        "GET /home",
        "POST /progress",
        "GET /progress/:itemId",
        "DELETE /progress/:itemId",
        "GET /list",
        "PUT /list/:itemId",
        "DELETE /list/:itemId",
        "GET /movies/:id",
        "GET /series/:id",
        "GET /slots",
        "GET /series/:id/episodes",
        "POST /movies/:id/enrich",
        "POST /series/:id/enrich"
    ],
    "./routes/epg": [
        "USE authMiddleware",
        "POST /init",
        "GET /search",
        "GET /debug/stats",
        "POST /parse",
        "GET /matched-channels",
        "GET /matched-channels-with-programs",
        "PUT /matched-channels/:channelId",
        "DELETE /matched-channels/:matchId",
        "PUT /matched-channels/:matchId/dummy-epg",
        "GET /channel-programs/:channelId",
        "POST /matched-channels/batch-update-category",
        "GET /:sessionId/categories",
        "GET /:sessionId/search",
        "GET /published-channels-with-programs",
        "GET /:sessionId",
        "GET /:sessionId/sources",
        "POST /:sessionId/match",
        "DELETE /:sessionId/match/:iptvChannelId"
    ]
};

const walk = (stack) => {
    const out = [];
    for (const l of stack) {
        if (l.route) for (const m of Object.keys(l.route.methods)) out.push(`${m.toUpperCase()} ${l.route.path}`);
        else if (l.name === 'router' && l.handle.stack) out.push(...walk(l.handle.stack));
        else out.push(`USE ${l.name || 'anon'}`);
    }
    return out;
};

for (const [key, names] of Object.entries(EXPORTS)) {
    const [mod, sub] = key.split('#');
    test(`${mod.replace('./services/', '')}${sub ? ' ' + sub : ''} exports the same names`, () => {
        const m = require(mod.replace('./', '../'));
        assert.deepStrictEqual(Object.keys(sub ? m[sub] : m), names);
    });
}

for (const [mod, routes] of Object.entries(ROUTES)) {
    test(`${mod.replace('./routes/', 'routes/')} keeps its routes, in order`, () => {
        assert.deepStrictEqual(walk(require(mod.replace('./', '../')).stack), routes);
    });
}

test('routes/iptvSources still exports refreshAccount (source refresh jobs use it)', () => {
    assert.strictEqual(typeof require('../routes/iptvSources').refreshAccount, 'function');
});

after(async () => {
    // Requiring these opens the pool and Redis; close what we can so the run exits.
    try { await require('../services/postgresService').pool.end(); } catch (_) { /* already closed */ }
    setTimeout(() => process.exit(0), 200).unref();
});
