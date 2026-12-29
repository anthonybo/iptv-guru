// The heavy background jobs. They share nothing in memory with the web pages, so they run in
// their own process (jobsWorker.js); the main server runs them only when it is alone.
// What they need to hear from it comes through services/processEvents.
const cron = require('node-cron');
const logger = require('../logger');

/** `ready` resolves once Postgres answers. */
function start(ready) {
  // Background stream tests, one account every 90 s, oldest first; yields to the user's own work.
  setTimeout(() => require('../../services/accountSweep').start(), 3 * 60 * 1000);
  // Per-account content counts (channels, HD, 4K, movies, shows) for the map view; database only, yields to the user.
  setTimeout(() => require('../../services/contentStats').start(), 60 * 1000);
  // Movie and show counts for accounts with no stored catalog: one account a minute, counted and discarded; yields to the user.
  setTimeout(() => require('../../services/vodCounts').start(), 5 * 60 * 1000);
  // Movies & TV rows per streaming service (Netflix, Max, …) from provider categories; every 6 h, yields to the user.
  setTimeout(() => require('../../services/vodServiceRows').start(), 3 * 60 * 1000);
  // Titles, posters and cast for movies and shows that have none yet, in small batches.
  require('../../services/tmdbEnrichmentService').start();

  // Rebuild epg_airing_now, the small "what is on now / next 3h" copy that
  // every live EPG lookup reads (migration 057), shortly after startup and
  // every 5 minutes. ~7s warm; one at a time via an advisory lock. Readers
  // filter on NOW(), so a missed run only loses programs starting late in the
  // window. Warn if it has gone stale.
  {
      const airingNow = require('../../services/epgAiringNowService');
      ready.then(() => setTimeout(() => airingNow.refreshAiringNow(), 15000));
      cron.schedule('*/5 * * * *', async () => {
          const result = await airingNow.refreshAiringNow();
          if (!result) await airingNow.warnIfStale();
      });
  }

  // Weekly purge of VOD/channel rows belonging to expired IPTV accounts.
  // An expired account serves nothing, so its rows are dead weight in both the
  // browse grid and the database; a renewal repopulates them on the next
  // refresh. Sunday 04:00, an hour after the team-aliases job so the two
  // heavy jobs don't overlap.
  try {
      const expiredSourceCleanup = require('../../services/expiredSourceCleanup');
      cron.schedule('0 4 * * 0', async () => {
          try {
              const t = await expiredSourceCleanup.purgeExpiredSourceData();
              if (t.sources > 0) {
                  logger.info(
                      `[expiredCleanup] weekly purge: ${t.sources} source(s), ` +
                      `${t.movies} movies, ${t.series} series, ${t.channels} channels`
                  );
              }
              // Same slot: the catalog's indexes bloat across refresh cycles
              // (DELETE-all + INSERT-all re-inserts every entry), which is what
              // turns a ~1 minute rebuild into a 14 minute one over time.
              await expiredSourceCleanup.reindexVodCatalogs();
              // Channel search: drop shadow rows whose account has no channels
              // left, then bring the distinct-name table back in line with the
              // shadow (migration 056). Orphans first so their names prune too.
              await expiredSourceCleanup.purgeOrphanedSearchRows();
              await expiredSourceCleanup.reconcileChannelNames();
          } catch (err) {
              logger.warn(`[expiredCleanup] weekly purge failed: ${err.message}`);
          }
      });
      logger.info('[expiredCleanup] Weekly purge scheduled (Sunday 04:00)');
  } catch (cronErr) {
      logger.warn(`[expiredCleanup] Cron schedule failed: ${cronErr.message}`);
  }
}

module.exports = { start };
