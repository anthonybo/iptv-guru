/**
 * The background jobs process: stream tests, content counts, title matching, clean-ups.
 *
 * Apart from the main server, so their work never slows a page or a stream, and a code change
 * does not cut one off half way. Restart it after changing a job:
 *   npm run restart:jobs --prefix backend
 */
require('dotenv').config();
const logger = require('./config/logger');
const postgresService = require('./services/postgresService');

require('./services/metricsService').recordsSystem = false; // the main server records it
require('./utils/exitWithParent')();
require('./config/server/processHandlers');
require('./services/processEvents').listen();

// Not config/server/dbReady: that also marks guide imports as interrupted by a restart, and
// theirs is another process, still importing.
const ready = postgresService.waitForReady()
  .catch((e) => logger.error(`[jobs] database not ready: ${e.message}`));
// A second copy of the app waits here, or both would test the same accounts at the same time.
ready.then(() => require('./services/onlyOne')('iptvguru-jobs')).then(() => {
  require('./config/server/backgroundJobs').start(ready);
  logger.info('[jobs] background jobs process started');
});
