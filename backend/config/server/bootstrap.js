// Process-level setup that runs before the Express app exists: data/cache
// directories, session-store reset, heap-usage logging. Runs on require
// (server.js requires it once, at this point in the boot order).
const path = require('path');
const fs = require('fs');
const v8 = require('v8');
const logger = require('../logger');
const { CACHE_DIR } = require('../constants');
const { storage } = require('../../utils/storageUtils');
const { setupPeriodicCleanup } = require('../../utils/cacheCleanup');
const BACKEND_DIR = path.join(__dirname, '..', '..');

// Add this after other initial configurations but before setting up middleware
// Ensure data directory exists for SQLite databases
const DATA_DIR = path.join(BACKEND_DIR, 'data');
if (!fs.existsSync(DATA_DIR)) {
  logger.info(`Creating data directory: ${DATA_DIR}`);
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Session storage - uses abstraction layer (Redis or In-Memory based on USE_REDIS)
logger.info('Initializing session storage');
const sessionStorage = require('../../utils/session');
// Clear any existing sessions on server restart
if (storage) {
  Object.keys(storage).forEach(key => {
    sessionStorage.clearSession(key);
  });
} else {
  logger.debug('No session storage to clear.');
}

// Configure heap size limits more conservatively
const heapSizeLimit = v8.getHeapStatistics().heap_size_limit;
const heapSizeMB = Math.round(heapSizeLimit / (1024 * 1024));

logger.info(`Node.js heap size limit: ${heapSizeMB} MB`);

// Add periodic memory usage logging
setInterval(() => {
  const memStats = process.memoryUsage();
  const heapUsedMB = Math.round(memStats.heapUsed / 1024 / 1024);
  const percentUsed = Math.round((memStats.heapUsed / heapSizeLimit) * 100);

  logger.debug(`Memory usage: heapUsed=${heapUsedMB}MB (${percentUsed}%), rss=${Math.round(memStats.rss / 1024 / 1024)}MB`);

  // Force garbage collection if we're using too much memory (more than 75%)
  if (global.gc && (memStats.heapUsed / heapSizeLimit) > 0.75) {
    logger.info('Memory usage high, forcing garbage collection');
    global.gc();
  }
}, 30 * 60 * 1000); // Check every 30 minutes

// DISABLED: Aggressive GC timer - Node.js handles GC automatically
// This was checking every minute and forcing GC, causing performance issues
// let lastGcTime = Date.now();
// setInterval(() => {
//   const timeSinceLastGc = Date.now() - lastGcTime;
//
//   // Enforce GC at least every 5 minutes
//   if (global.gc && timeSinceLastGc > 5 * 60 * 1000) {
//     logger.info('Performing scheduled garbage collection');
//     global.gc();
//     lastGcTime = Date.now();
//   }
// }, 60 * 1000); // Check every minute

// Add this near the top of server.js
if (process.env.NODE_ENV === 'production') {
  // Enable garbage collection exposure when running with --expose-gc
  global.gc = global.gc || (() => {
    logger.warn('Garbage collection not available. Run node with --expose-gc');
  });
}

// Ensure cache directory exists and has correct permissions
try {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    logger.info(`Created cache directory: ${CACHE_DIR}`);
  }
  const testFile = path.join(CACHE_DIR, 'test.txt');
  fs.writeFileSync(testFile, 'test');
  fs.unlinkSync(testFile);
  logger.info(`Cache directory is writable: ${CACHE_DIR}`);
  
  // Set up periodic cache cleanup (every 24 hours, keep files up to 7 days)
  setupPeriodicCleanup(24, 7);
} catch (e) {
  logger.error(`Cache directory setup failed: ${e.message}`, { stack: e.stack });
}

