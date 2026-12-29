// Startup database init (EPG + IPTV Postgres services). Runs on require.
const logger = require('../logger');
const { dbReady } = require('./dbReady');

// Initialize database on startup
(async () => {
  try {
    await dbReady; // don't query while Postgres is still recovering
    // Initialize PostgreSQL EPG database service
    const epgDatabaseService = require('../../services/epgDatabaseService');
    const epgQueryService = require('../../services/epgQueryService');
    await epgDatabaseService.init();
    logger.info('EPG database initialized successfully (PostgreSQL)');

    // Get database stats
    const stats = await epgQueryService.getDatabaseStats();
    logger.info(`Database contains ${stats.channelCount} channels and ${stats.programCount} programs`);

    // Initialize IPTV database (Postgres)
    const iptvDb = require('../../services/iptvDatabase');
    await iptvDb.connect();
    logger.info(`IPTV database initialized successfully (${iptvDb.getDatabaseType()})`);
  } catch (error) {
    logger.error(`Database initialization failed: ${error.message}`);
  }
})();
