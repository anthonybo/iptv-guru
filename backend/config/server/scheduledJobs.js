// Jobs that feed this process's memory, which its pages read: live events, event
// listings, live scores, commercial catalog, team aliases. Runs on require.
const logger = require('../logger');
const { dbReady } = require('./dbReady');

// EPG refresh runs in its own process, backend/workers/epgSync.js, started by
// launchd every 30 minutes (~/Library/LaunchAgents/com.iptvguru.epgsync.plist)
// and by "Update now" (/api/epg-sync/run). The old in-process 3 AM cron ran on
// 2 of 8 days (the laptop sleeps at 3 AM and node-cron never catches up) and
// imported 4M programmes in 1h41m; see workers/epgSync.js.
const cron = require('node-cron');

// Set up automatic live events refresh schedule
// Run daily at 6 AM to fetch upcoming sports events
const liveEventsService = require('../../services/liveEventsService');
// Live events table needs to stay current as today's games progress —
// daily-at-6am missed any game that started after the cron tick (and
// any cron miss left us 24h+ stale, which was the "MLB game live but
// not in ticker" symptom). Refresh every 3h plus once on startup.
logger.info('Setting up automatic live events refresh schedule: every 3 hours + on startup');

const runLiveEventsRefresh = async (trigger = 'scheduled') => {
  logger.info(`Starting live events refresh (${trigger})`);
  try {
    const result = await liveEventsService.refreshLiveEvents();
    if (result.success) {
      logger.info(`Live events refresh completed (${trigger}): fetched=${result.totalFetched}, stored=${result.totalStored}, errors=${result.errors}`);
    } else {
      logger.error(`Live events refresh failed (${trigger}): ${result.error}`);
    }
  } catch (error) {
    logger.error(`Live events refresh error (${trigger}): ${error.message}`);
  }
};

cron.schedule('0 */3 * * *', () => runLiveEventsRefresh('cron'));

// Per-game channel names (ESPN+ slots, PPV, league passes) are renamed by
// providers daily; refresh just those categories on the best accounts until
// enough are fresh to run four games with backups. Light by design: one
// account at a time, a few small API calls each. See eventListingsRefresher.
const eventListingsRefresher = require('../../services/eventListingsRefresher');
setTimeout(() => eventListingsRefresher.runCycle('startup'), 90 * 1000);
cron.schedule('*/30 * * * *', () => eventListingsRefresher.runCycle('cron'));

// Fire once at startup, after Postgres is ready (+ a short delay so other
// services settle). Gating on dbReady avoids the upsert error flood when the
// DB is still recovering; the HTTP server still came up immediately above.
dbReady.then(() => setTimeout(() => runLiveEventsRefresh('startup'), 5000));

logger.info('Automatic live events refresh schedule configured successfully');

// Start live scores background updates (every 30 seconds), once the DB is up
// so the first reconciliation pass doesn't flood the log with upsert failures.
const liveScoresService = require('../../services/liveScoresService');
dbReady.then(() => liveScoresService.startBackgroundUpdates(30000)); // 30 seconds

logger.info('Live scores background updates started (30s interval)');

// Load the shared commercial ad-creative catalog into memory so live
// fingerprint matching works immediately (and cold-start shrinks across
// restarts). Safe no-op if migration 053 hasn't been applied.
dbReady.then(() => require('../../services/commercialFingerprintService').loadCatalog());

// Team-alias registry: create the table if missing. Seeding from
// ESPN is a separate script (backend/scripts/seedTeamAliases.js).
const teamAliasesService = require('../../services/teamAliasesService');
dbReady.then(() => teamAliasesService.initialize())
    .then(async () => {
        // Seed (or refresh) the alias table once at boot when it looks
        // empty. This is cheap — 15 ESPN requests, ~500 rows upserted —
        // and means fresh installs don't need to manually run the
        // seedTeamAliases script before the matcher is useful.
        try {
            const existing = await teamAliasesService.count();
            if (existing < 100) {
                logger.info(`[TeamAliases] Only ${existing} rows — seeding from ESPN on boot...`);
                const result = await teamAliasesService.seedFromEspn();
                logger.info(
                    `[TeamAliases] Boot seed done: ${result.inserted} upserted, ${result.failed} failed`
                );
            }
        } catch (seedErr) {
            logger.warn(`[TeamAliases] Boot seed skipped: ${seedErr.message}`);
        }

        // Weekly refresh — picks up new teams (e.g. San Diego FC 2025)
        // and any ESPN metadata changes without manual intervention.
        // Runs Sunday 03:00 local time — off-hours for anyone using
        // this for live sports on weekend evenings.
        try {
            cron.schedule('0 3 * * 0', async () => {
                try {
                    logger.info('[TeamAliases] Weekly refresh starting...');
                    const result = await teamAliasesService.seedFromEspn();
                    logger.info(
                        `[TeamAliases] Weekly refresh complete: ${result.inserted} upserted, ${result.failed} failed`
                    );
                } catch (err) {
                    logger.warn(`[TeamAliases] Weekly refresh failed: ${err.message}`);
                }
            });
            logger.info('[TeamAliases] Weekly refresh scheduled (Sunday 03:00)');
        } catch (cronErr) {
            logger.warn(`[TeamAliases] Cron schedule failed: ${cronErr.message}`);
        }
    })
    .catch(err => {
        logger.error(`[TeamAliases] Startup init failed: ${err.message}`);
    });

// Channel lists go to the TV list server as they change, if there is one.
dbReady.then(() => require('../../services/tvServer').start());

// The heavy ones (stream tests, counts, title matching, clean-ups): in jobsWorker.js when it runs.
if (process.env.BACKGROUND_JOBS !== 'separate') require('./backgroundJobs').start(dbReady);
