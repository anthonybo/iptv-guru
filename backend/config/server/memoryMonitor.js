// Periodic memory reporting and scheduled GC. Runs on require.
const v8 = require('v8');
const logger = require('../logger');

// Report current memory usage
function reportMemoryUsage() {
  const memoryUsage = process.memoryUsage();
  const heapUsedMB = Math.round(memoryUsage.heapUsed / 1024 / 1024);
  const heapTotalMB = Math.round(memoryUsage.heapTotal / 1024 / 1024);
  const rss = Math.round(memoryUsage.rss / 1024 / 1024);
  
  logger.info(`Memory usage: ${heapUsedMB}MB / ${heapTotalMB}MB (RSS: ${rss}MB)`);

  // Compare against the heap *limit*, not heapTotal. heapTotal is only what V8
  // has currently committed, and it tracks heapUsed closely — so the old
  // `heapUsed > heapTotal * 0.8` test fired constantly at trivial usage (it
  // logged "High memory usage detected" at 45MB/51MB) while telling us nothing
  // about real headroom. It also stayed true during the genuine 4.3GB event,
  // where the repeated forced GCs reclaimed nothing because the data was live.
  const usedFraction = memoryUsage.heapUsed / v8.getHeapStatistics().heap_size_limit;
  if (global.gc && usedFraction > 0.75) {
    logger.info(`High memory usage detected (${Math.round(usedFraction * 100)}% of heap limit), triggering garbage collection`);
    global.gc();

    // Report memory usage after GC
    const afterGC = process.memoryUsage();
    const afterHeapUsedMB = Math.round(afterGC.heapUsed / 1024 / 1024);
    const afterHeapTotalMB = Math.round(afterGC.heapTotal / 1024 / 1024);
    logger.info(`Memory after GC: ${afterHeapUsedMB}MB / ${afterHeapTotalMB}MB`);
  }
}

// Log the node memory limit. Read it from V8 rather than scanning process.argv:
// under nodemon the --max-old-space-size flag is passed to the child differently
// and never appears in argv, so the old check always took the else branch and
// logged "using default heap size limit" directly under the line reporting the
// real (explicitly configured) limit.
logger.info(`Node.js heap size limit: ${Math.round(v8.getHeapStatistics().heap_size_limit / (1024 * 1024))} MB`);

// Schedule periodic memory usage reporting
setInterval(reportMemoryUsage, 5 * 60 * 1000); // Every 5 minutes

// Schedule periodic garbage collection
if (global.gc) {
  setInterval(() => {
    logger.debug('Running scheduled garbage collection');
    global.gc();
  }, 10 * 60 * 1000); // Every 10 minutes
}
