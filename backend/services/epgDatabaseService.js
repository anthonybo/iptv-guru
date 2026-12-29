/**
 * EPG Database Service - PostgreSQL Implementation
 * Uses COPY for 10-100x faster bulk inserts. The code lives in services/epg/db/.
 */
const logger = require('../config/logger');
const { ensureProgramsPartition, dropProgramsPartition, isProgramsPartitioned } = require('./epg/db/partitions');

const epgDatabaseService = {
  /**
   * Initialize database connection (no-op for PostgreSQL, pool already initialized)
   */
  async init() {
    logger.info('PostgreSQL EPG service initialized (using shared pool)');
  },

  // Expose lifecycle helpers so the parser service + tests can drive them.
  ensureProgramsPartition,
  dropProgramsPartition,
  isProgramsPartitioned,

  ...require('./epg/db/save'),
  ...require('./epg/db/read'),
  ...require('./epg/db/maintenance')
};

module.exports = epgDatabaseService;
