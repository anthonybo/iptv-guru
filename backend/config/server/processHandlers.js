// SIGTERM/SIGINT shutdown and the uncaughtException policy. Runs on require.
const logger = require('../logger');
const metricsService = require('../../services/metricsService');

// Handle process termination gracefully
process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, shutting down server');

  // Flush metrics queue before exit
  await metricsService.shutdown();

  process.exit(0);
});

process.on('SIGINT', async () => {
  logger.info('SIGINT received, shutting down server');

  // Flush metrics queue before exit
  await metricsService.shutdown();

  process.exit(0);
});

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  logger.error(`Uncaught exception: ${error.message}`, { stack: error.stack });
  
  // Force garbage collection if available
  if (global.gc) {
    logger.info('Forcing garbage collection after uncaught exception');
    global.gc();
  }
  
  // Don't exit the process for non-critical errors
  if (error.message.includes('ECONNRESET') || 
      error.message.includes('socket hang up') ||
      error.message.includes('write after end')) {
    logger.warn('Non-critical error, continuing execution');
  } else {
    // For critical errors, exit after a delay to allow logging
    setTimeout(() => {
      process.exit(1);
    }, 1000);
  }
});
