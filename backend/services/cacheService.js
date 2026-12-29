/**
 * Cache Service - handles file caching operations with support for large data.
 * The code lives in services/cacheFiles/.
 */
const {
    isCacheValid, readCache, sanitizeFilename, getCacheRemainingHours,
    isValidCacheStructure, readJsonFromFile
} = require('./cacheFiles/files');
const { writeChunkedCache, readChunkedCache } = require('./cacheFiles/chunked');
const {
    writeCache, readEpgSourcesCache, loadEpgSourcesWithProgress,
    getChannelsCachePath, getEpgSourcesCachePath
} = require('./cacheFiles/sources');

module.exports = {
    isCacheValid,
    readCache,
    writeCache,
    writeChunkedCache,
    readChunkedCache,
    readEpgSourcesCache,
    loadEpgSourcesWithProgress,
    getChannelsCachePath,
    getEpgSourcesCachePath,
    sanitizeFilename,
    getCacheRemainingHours,
    readJsonFromFile,
    isValidCacheStructure
};
