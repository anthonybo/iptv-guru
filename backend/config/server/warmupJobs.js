// Post-listen warmups gated on the DB: breaking-events match warmer, hot-table
// prewarm, unloaded-account flagging, channel-search catch-up, epg_airing_now.
// Runs on require.
const logger = require('../logger');
const postgresService = require('../../services/postgresService');
const { dbReady } = require('./dbReady');

// Keep the breaking-events channel-match index warm so the first Breaking
// tab load doesn't eat the ~40s cold-cache hit on the 874k-row search table.
try { require('../../services/breakingEvents').startMatchWarmer(); } catch (e) { logger.warn(`[Boot] breaking warmer not started: ${e.message}`); }

// After Postgres is ready, warm the channel-search table + indexes into cache.
// A Postgres restart flushes its cache, so without this the first interactive
// search after a restart is a slow cold read that times out and returns empty.
// Deferred a couple seconds so it doesn't fight the very first request burst,
// but kept short to minimize the cold-search window right after a restart;
// the prewarm itself is ~1s and holds one of 50 pool connections. Fire-and-forget.
dbReady.then(() => setTimeout(() => postgresService.prewarmHotTables(), 2000));

// An add killed by a restart leaves its account with no channels and no error;
// mark those so they show as failing with the reason (they refresh normally).
dbReady.then(() => postgresService.flagUnloadedSources()
  .catch((e) => logger.warn(`[startup] could not check for unloaded accounts: ${e.message}`)));

// Accounts saved just before a restart may still be queued for their search
// rows (channel_search_pending); rebuild them once the startup burst settles.
dbReady.then(() => setTimeout(() => require('../../services/channelSearchSync').runNow(), 15000));

// Rebuild epg_airing_now, the small "what is on now / next 3h" copy that
// every live EPG lookup reads (migration 057), shortly after startup and
// every 5 minutes. ~7s warm; one at a time via an advisory lock. Readers
// filter on NOW(), so a missed run only loses programs starting late in the
// window. Warn if it has gone stale.
{
    const airingNow = require('../../services/epgAiringNowService');
    dbReady.then(() => setTimeout(() => airingNow.refreshAiringNow(), 15000));
    require('node-cron').schedule('*/5 * * * *', async () => {
        const result = await airingNow.refreshAiringNow();
        if (!result) await airingNow.warnIfStale();
    });
}
