/** The cache of all guide sources together: an index file plus one entry per source. */
const fs = require('fs');
const path = require('path');
const logger = require('../../config/logger');
const { CACHE_DIR } = require('../../config/constants');
const { sanitizeFilename } = require('./files');
const { writeChunkedCache, readChunkedCache } = require('./chunked');

/**
 * Writes data to cache file with support for large datasets
 * Implements chunking to handle large EPG datasets
 * 
 * @param {string} filePath - Path to the cache file
 * @param {any} data - Data to cache
 * @returns {boolean} True if cache was written successfully
 */
function writeCache(filePath, data) {
    try {
        // Special handling for epgSources which can be extremely large
        if (filePath.includes('epgSources') && typeof data === 'object') {
            // Create a subdirectory for chunked EPG sources
            const chunkDir = `${filePath}_chunks`;
            if (!fs.existsSync(chunkDir)) {
                fs.mkdirSync(chunkDir, { recursive: true });
            }

            // Store metadata and index in the main file
            const sourceIndex = {};
            let totalChannels = 0;
            let totalPrograms = 0;

            // Process each EPG source separately
            Object.keys(data).forEach((sourceKey, index) => {
                try {
                    const source = data[sourceKey];

                    // Get statistics before potentially modifying the source
                    const channelCount = source.channels ? source.channels.length : 0;
                    const programCount = source.programs ? source.programs.length : 0;
                    totalChannels += channelCount;
                    totalPrograms += programCount;

                    // Determine if this source is too large for standard caching
                    const isLargeSource =
                        (channelCount > 10000) ||
                        (programCount > 500000) ||
                        (source.isLargeSource === true);

                    // Add index info
                    sourceIndex[sourceKey] = {
                        index: index,
                        channelCount,
                        programCount,
                        timestamp: Date.now()
                    };

                    if (isLargeSource) {
                        // Use chunked approach for large sources
                        logger.debug(`Source ${sourceKey} is very large, using chunked storage`);
                        const metadata = writeChunkedCache(source, sourceKey, chunkDir);

                        if (metadata) {
                            // Update the index with chunked metadata
                            sourceIndex[sourceKey].isChunked = true;
                            sourceIndex[sourceKey].chunksMetadataPath = path.relative(CACHE_DIR, path.join(chunkDir, `${sanitizeFilename(sourceKey)}_metadata.json`));
                        } else {
                            // Mark as uncacheable but available
                            sourceIndex[sourceKey].uncacheable = true;
                            sourceIndex[sourceKey].error = "Failed to cache large source";
                            logger.warn(`Source ${sourceKey} marked as uncacheable but available in memory`);
                        }
                    } else {
                        // Standard approach for normal-sized sources
                        const chunkPath = path.join(chunkDir, `source_${index}_${sanitizeFilename(sourceKey)}.json`);
                        sourceIndex[sourceKey].chunkPath = path.relative(CACHE_DIR, chunkPath);

                        // Write the source data to its own file
                        fs.writeFileSync(chunkPath, JSON.stringify(source));
                        logger.debug(`Cached EPG source ${sourceKey} (${channelCount} channels, ${programCount} programs)`);
                    }
                } catch (err) {
                    logger.warn(`Skipped caching source ${sourceKey}: ${err.message}`);
                    // Mark as uncacheable but available
                    sourceIndex[sourceKey] = {
                        index: index,
                        channelCount: source?.channels ? source.channels.length : 0,
                        programCount: source?.programs ? source.programs.length : 0,
                        uncacheable: true,
                        error: err.message
                    };
                }
            });

            // Write the index file
            fs.writeFileSync(filePath, JSON.stringify({
                _cacheType: 'epgSourceIndex',
                _totalSources: Object.keys(sourceIndex).length,
                _totalChannels: totalChannels,
                _totalPrograms: totalPrograms,
                _timestamp: Date.now(),
                sources: sourceIndex
            }));

            logger.info(`Cached EPG source index: ${Object.keys(sourceIndex).length} sources, ${totalChannels} channels, ${totalPrograms} programs`);
            return true;
        } else {
            // Standard caching for other types of data
            fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
            logger.info(`Cached data to ${filePath}`);
            return true;
        }
    } catch (e) {
        logger.error(`Failed to write cache: ${e.message}`, { filePath });
        return false;
    }
}

/**
 * Reads EPG sources from cache with improved error handling
 * Supports chunked large sources
 * 
 * @param {string} filePath - Path to the cache file
 * @returns {object|null} The combined EPG sources or null if cache read fails
 */
function readEpgSourcesCache(filePath) {
    try {
        logger.info(`Reading EPG sources cache from ${filePath}`);

        // Check if file exists
        if (!fs.existsSync(filePath)) {
            logger.error(`EPG sources cache file not found: ${filePath}`);
            return null;
        }

        // Parse the index file
        const indexData = JSON.parse(fs.readFileSync(filePath, 'utf8'));

        // Validate cache structure
        if (indexData._cacheType !== 'epgSourceIndex') {
            logger.error(`Invalid EPG cache structure: missing _cacheType`);
            return null;
        }

        if (!indexData.sources || typeof indexData.sources !== 'object') {
            logger.error(`Invalid EPG cache structure: missing or invalid sources object`);
            return null;
        }

        const sources = {};
        const chunkDir = `${filePath}_chunks`;

        // Check if chunk directory exists
        if (!fs.existsSync(chunkDir)) {
            logger.error(`EPG chunks directory not found: ${chunkDir}`);
            return null;
        }

        // Track source loading status
        const sourceResults = {
            success: 0,
            failed: 0,
            skipped: 0,
            uncacheable: 0
        };

        // Load each source
        for (const sourceKey of Object.keys(indexData.sources)) {
            try {
                const sourceInfo = indexData.sources[sourceKey];

                // Handle uncacheable sources - they will be reloaded but not treated as missing
                if (sourceInfo.uncacheable) {
                    logger.debug(`Source ${sourceKey} was marked as uncacheable but available in memory`);
                    sourceResults.uncacheable++;
                    continue;
                }

                // Handle chunked large sources
                if (sourceInfo.isChunked && sourceInfo.chunksMetadataPath) {
                    const metadataPath = path.join(CACHE_DIR, sourceInfo.chunksMetadataPath);

                    if (!fs.existsSync(metadataPath)) {
                        logger.warn(`Chunked metadata file not found: ${metadataPath}`);
                        sourceResults.failed++;
                        continue;
                    }

                    try {
                        const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
                        const chunkedSource = readChunkedCache(metadata, chunkDir);

                        if (chunkedSource && chunkedSource.channels && chunkedSource.channels.length > 0) {
                            sources[sourceKey] = chunkedSource;
                            sourceResults.success++;
                            logger.debug(`Loaded chunked source ${sourceKey}`);
                        } else {
                            logger.warn(`Failed to load chunked source ${sourceKey}`);
                            sourceResults.failed++;
                        }
                        continue;
                    } catch (chunkErr) {
                        logger.error(`Error loading chunked source ${sourceKey}: ${chunkErr.message}`);
                        sourceResults.failed++;
                        continue;
                    }
                }

                // Standard single-file sources
                if (!sourceInfo.chunkPath) {
                    logger.warn(`Missing chunk path for source ${sourceKey}`);
                    sourceResults.skipped++;
                    continue;
                }

                const chunkPath = path.join(CACHE_DIR, sourceInfo.chunkPath);

                if (!fs.existsSync(chunkPath)) {
                    logger.warn(`Chunk file not found for source ${sourceKey}: ${chunkPath}`);
                    sourceResults.skipped++;
                    continue;
                }

                // Read and parse the source data
                const sourceData = fs.readFileSync(chunkPath, 'utf8');
                sources[sourceKey] = JSON.parse(sourceData);

                // Validate basic source structure
                if (!sources[sourceKey].channels || !Array.isArray(sources[sourceKey].channels)) {
                    logger.warn(`Invalid source structure for ${sourceKey}: missing channels array`);
                    delete sources[sourceKey];
                    sourceResults.failed++;
                    continue;
                }

                sourceResults.success++;
            } catch (err) {
                logger.error(`Failed to load source ${sourceKey}: ${err.message}`);
                sourceResults.failed++;
            }
        }

        logger.info(`Loaded ${sourceResults.success} sources from cache. Failed: ${sourceResults.failed}, Skipped: ${sourceResults.skipped}, Uncacheable but available: ${sourceResults.uncacheable}`);

        // Check for critical sources
        // Only consider sources that were actually in the index and not marked as uncacheable
        const criticalSources = ['strongepg', 'epgshare01'];
        const indexedSourceKeys = Object.keys(indexData.sources);

        // Check which critical sources were in the index and not marked as uncacheable
        const expectedCriticalSources = indexedSourceKeys.filter(key =>
            criticalSources.some(critical => key.includes(critical)) &&
            !indexData.sources[key].uncacheable
        );

        // Check if we're missing any critical sources that should be available
        const missingSources = expectedCriticalSources.filter(criticalKey =>
            !Object.keys(sources).some(key => key === criticalKey)
        );

        if (Object.keys(sources).length === 0) {
            logger.warn(`No sources loaded from cache, forcing reload`);
            return null;
        }

        if (missingSources.length > 0) {
            logger.warn(`Missing critical sources that were in the index: ${missingSources.join(', ')}, forcing reload`);
            return null;
        }

        return sources;
    } catch (e) {
        logger.error(`Failed to read EPG sources cache: ${e.message}`, { stack: e.stack });
        return null;
    }
}

/**
 * Loads EPG sources from cache with progress updates
 * 
 * @param {string} sourcesFile - Path to the EPG sources cache file
 * @param {Function} progressCallback - Callback for progress updates
 * @returns {Promise<Object|null>} EPG sources or null if loading fails
 */
async function loadEpgSourcesWithProgress(sourcesFile, progressCallback) {
    try {
        logger.info(`Loading EPG sources from ${sourcesFile} with progress updates`);

        // First read the index file
        const indexData = JSON.parse(fs.readFileSync(sourcesFile, 'utf8'));

        // Validate cache structure
        if (indexData._cacheType !== 'epgSourceIndex') {
            logger.error(`Invalid EPG cache structure: missing _cacheType`);
            return null;
        }

        if (!indexData.sources || typeof indexData.sources !== 'object') {
            logger.error(`Invalid EPG cache structure: missing or invalid sources object`);
            return null;
        }

        const sources = {};
        const chunkDir = `${sourcesFile}_chunks`;

        // Check if chunk directory exists
        if (!fs.existsSync(chunkDir)) {
            logger.error(`EPG chunks directory not found: ${chunkDir}`);
            return null;
        }

        // Track source loading status
        const sourceResults = {
            success: 0,
            failed: 0,
            skipped: 0,
            uncacheable: 0
        };

        // Process each source with progress updates
        const sourceKeys = Object.keys(indexData.sources);
        for (let i = 0; i < sourceKeys.length; i++) {
            const sourceKey = sourceKeys[i];
            const sourceInfo = indexData.sources[sourceKey];

            // Calculate progress
            const progress = {
                current: i + 1,
                total: sourceKeys.length,
                percent: ((i + 1) / sourceKeys.length) * 100
            };

            // Call progress callback to update the client
            if (progressCallback) {
                progressCallback(sourceKey, progress);
            }

            // Handle uncacheable sources - they will be reloaded but not treated as missing
            if (sourceInfo.uncacheable) {
                logger.info(`Source ${sourceKey} was marked as uncacheable but available in memory`);
                sourceResults.uncacheable++;
                continue;
            }

            // Handle chunked large sources
            if (sourceInfo.isChunked && sourceInfo.chunksMetadataPath) {
                const metadataPath = path.join(CACHE_DIR, sourceInfo.chunksMetadataPath);

                if (!fs.existsSync(metadataPath)) {
                    logger.warn(`Chunked metadata file not found: ${metadataPath}`);
                    sourceResults.failed++;
                    continue;
                }

                try {
                    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
                    const chunkedSource = readChunkedCache(metadata, chunkDir);

                    if (chunkedSource && chunkedSource.channels && chunkedSource.channels.length > 0) {
                        sources[sourceKey] = chunkedSource;
                        sourceResults.success++;
                        logger.info(`Successfully loaded chunked source ${sourceKey}`);
                    } else {
                        logger.warn(`Failed to load chunked source ${sourceKey}`);
                        sourceResults.failed++;
                    }
                    continue;
                } catch (chunkErr) {
                    logger.error(`Error loading chunked source ${sourceKey}: ${chunkErr.message}`);
                    sourceResults.failed++;
                    continue;
                }
            }

            // Standard single-file sources
            if (!sourceInfo.chunkPath) {
                logger.warn(`Missing chunk path for source ${sourceKey}`);
                sourceResults.skipped++;
                continue;
            }

            const chunkPath = path.join(CACHE_DIR, sourceInfo.chunkPath);

            if (!fs.existsSync(chunkPath)) {
                logger.warn(`Chunk file not found for source ${sourceKey}: ${chunkPath}`);
                sourceResults.skipped++;
                continue;
            }

            // Read and parse the source data
            try {
                const sourceData = fs.readFileSync(chunkPath, 'utf8');
                sources[sourceKey] = JSON.parse(sourceData);

                // Validate basic source structure
                if (!sources[sourceKey].channels || !Array.isArray(sources[sourceKey].channels)) {
                    logger.warn(`Invalid source structure for ${sourceKey}: missing channels array`);
                    delete sources[sourceKey];
                    sourceResults.failed++;
                    continue;
                }

                logger.debug(`Loaded EPG source from ${chunkPath}`, {
                    sourceKey,
                    channelCount: sources[sourceKey].channels.length,
                    channelMapSize: sources[sourceKey].channelMap ? Object.keys(sources[sourceKey].channelMap).length : 0,
                    programCount: sources[sourceKey].programs ? sources[sourceKey].programs.length : 0
                });

                sourceResults.success++;
            } catch (err) {
                logger.error(`Failed to load source ${sourceKey}: ${err.message}`);
                sourceResults.failed++;
            }
        }

        logger.info(`Loaded ${sourceResults.success} sources from cache. Failed: ${sourceResults.failed}, Skipped: ${sourceResults.skipped}, Uncacheable but available: ${sourceResults.uncacheable}`);

        // Only consider it a success if we loaded some sources
        if (Object.keys(sources).length === 0) {
            logger.warn(`No sources loaded from cache, forcing reload`);
            return null;
        }

        return sources;
    } catch (e) {
        logger.error(`Failed to read EPG sources cache with progress: ${e.message}`, { stack: e.stack });
        return null;
    }
}

/**
 * Gets the path to cache file for channels
 * 
 * @param {string} cacheKey - Cache key
 * @returns {string} Path to cache file
 */
function getChannelsCachePath(cacheKey) {
    return path.join(CACHE_DIR, `${cacheKey}_channels.json`);
}

/**
 * Gets the path to cache file for EPG sources
 * 
 * @param {string} cacheKey - Cache key
 * @returns {string} Path to cache file
 */
function getEpgSourcesCachePath(cacheKey) {
    return path.join(CACHE_DIR, `${cacheKey}_epgSources.json`);
}

module.exports = {
    writeCache,
    readEpgSourcesCache,
    loadEpgSourcesWithProgress,
    getChannelsCachePath,
    getEpgSourcesCachePath
};
