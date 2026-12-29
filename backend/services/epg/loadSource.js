/**
 * Loads one XMLTV source (or all of them) into memory, with a 24 h copy on disk.
 * The guide in Postgres does not come from here: that is epgParserService.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const logger = require('../../utils/logger');
const configService = require('../configService');
const { loadXtreamEPG } = require('./xtream');
const { createTestEpgSource } = require('./testSource');

/**
 * Load EPG data from all configured external URLs
 * @param {Object} options - Options for loading EPG data
 * @param {boolean} [options.forceRefresh=false] - Force refresh of EPG data
 * @param {number} [options.maxChannelsPerSource=0] - Maximum channels to load per source (0 = unlimited)
 * @returns {Promise<Array>} - Array of EPG sources with data
 */
async function loadAllExternalEPGs(session = null, options = {}) {
    // Default options
    const defaultOptions = {
        forceRefresh: false,
        maxChannelsPerSource: 0 // 0 means no limit
    };

    const mergedOptions = { ...defaultOptions, ...options };
    logger.info(`Loading all external EPGs with options: ${JSON.stringify(mergedOptions)}`);

    // Get list of EPG sources from config
    let epgSources = [];
    try {
        const config = await configService.getConfig();
        epgSources = config.epgSources || [];

        // If no sources in config, use constants
        if (!epgSources || epgSources.length === 0) {
            const constants = require('../../config/constants');
            if (constants && constants.EXTERNAL_EPG_URLS && constants.EXTERNAL_EPG_URLS.length > 0) {
                logger.info(`No EPG sources in config, using ${constants.EXTERNAL_EPG_URLS.length} sources from constants`);
                epgSources = constants.EXTERNAL_EPG_URLS;
            }
        }
    } catch (error) {
        logger.error(`Error loading EPG sources from config: ${error.message}`);

        // Fallback to constants
        try {
            const constants = require('../../config/constants');
            if (constants && constants.EXTERNAL_EPG_URLS) {
                logger.info(`Using ${constants.EXTERNAL_EPG_URLS.length} sources from constants as fallback`);
                epgSources = constants.EXTERNAL_EPG_URLS;
            }
        } catch (fallbackError) {
            logger.error(`Failed to load fallback EPG sources: ${fallbackError.message}`);
        }
    }

    // Also load user-added EPG sources from database
    try {
        const iptvDatabaseService = require('../iptvDatabase');
        const iptvDb = await iptvDatabaseService.connect();
        const userSources = await new Promise((resolve, reject) => {
            iptvDb.all('SELECT url FROM user_epg_sources WHERE enabled = 1', [], (err, rows) => {
                if (err) reject(err);
                else resolve(rows || []);
            });
        });

        if (userSources && userSources.length > 0) {
            const userUrls = userSources.map(s => s.url);
            logger.info(`Adding ${userUrls.length} user EPG sources to bulk refresh`);
            epgSources = [...epgSources, ...userUrls];
        }
    } catch (userSourceError) {
        logger.warn(`Could not load user EPG sources: ${userSourceError.message}`);
    }

    if (!epgSources || epgSources.length === 0) {
        logger.warn('No EPG sources configured');
        return [];
    }

    logger.info(`Found ${epgSources.length} total EPG sources to load (config + user sources)`);

    // Load each source in parallel
    const results = await Promise.all(
        epgSources.map(async (sourceUrl) => {
            try {
                logger.info(`Loading EPG data from ${sourceUrl}`);
                return await loadSingleEpgSource(sourceUrl, mergedOptions);
            } catch (error) {
                logger.error(`Failed to load EPG from ${sourceUrl}: ${error.message}`);
                return {
                    url: sourceUrl,
                    error: error.message,
                    success: false
                };
            }
        })
    );

    logger.info(`Completed loading all external EPGs, got ${results.length} results`);
    return results;
}

/**
 * Load EPG data from a single source URL
 * @param {string} url - URL of the EPG source
 * @param {Object} options - Loading options
 * @param {boolean} [options.forceRefresh=false] - Force refresh of EPG data
 * @param {number} [options.maxChannelsToProcess=0] - Maximum channels to process (0 = unlimited)
 * @param {Function} [options.onProgress] - Progress callback function
 * @returns {Promise<Object>} - Object containing EPG data
 */
async function loadSingleEpgSource(url, options = {}) {
    // Default options
    const defaultOptions = {
        forceRefresh: false,
        maxChannelsToProcess: 0, // 0 means no limit
        onProgress: (progress) => {
            logger.debug(`Progress update: ${JSON.stringify(progress)}`);
        }
    };
    
    const mergedOptions = { ...defaultOptions, ...options };
    logger.info(`Loading EPG data from ${url} with options: ${JSON.stringify({
        ...mergedOptions,
        onProgress: mergedOptions.onProgress ? 'Function defined' : 'No function'
    })}`);
    
    try {
        // Progress reporting
        mergedOptions.onProgress({
            stage: 'start',
            percent: 0,
            message: `Starting EPG load from ${url}`,
            details: { url }
        });
        
        // Special handling for Xtream API URLs
        if (url.includes('/player_api.php') || url.match(/https?:\/\/[^\/]+\/c\//) || url.includes('username=') && url.includes('password=')) {
            logger.info(`Detected Xtream API URL: ${url}`);
            mergedOptions.onProgress({
                stage: 'detect',
                percent: 5,
                message: 'Detected Xtream API URL',
                details: { url, type: 'xtream' }
            });
            
            // Extract username and password from the URL if present
            let username = '';
            let password = '';
            let baseUrl = '';
            
            if (url.includes('username=') && url.includes('password=')) {
                // Extract from query parameters
                const urlObj = new URL(url);
                username = urlObj.searchParams.get('username') || '';
                password = urlObj.searchParams.get('password') || '';
                
                // Remove username and password from the URL for the base URL
                urlObj.searchParams.delete('username');
                urlObj.searchParams.delete('password');
                baseUrl = urlObj.origin + urlObj.pathname;
            } else if (url.match(/https?:\/\/[^\/]+\/c\//)) {
                // Extract from URL path format: http://domain.com/c/username/password/...
                const parts = url.split('/');
                const domainIndex = parts.findIndex(part => part.includes(':'));
                if (domainIndex > 0 && parts.length > domainIndex + 3) {
                    username = parts[domainIndex + 2];
                    password = parts[domainIndex + 3];
                    baseUrl = parts.slice(0, domainIndex + 2).join('/');
                }
            }
            
            if (username && password && baseUrl) {
                logger.info(`Loading Xtream EPG with credentials from ${baseUrl}`);
                return loadXtreamEPG(baseUrl, username, password, mergedOptions);
            } else {
                logger.warn(`Could not extract Xtream credentials from URL: ${url}`);
            }
        }
        
        // For test purposes, if URL is 'test://epg', return test data
        if (url === 'test://epg') {
            logger.info('Generating test EPG data');
            mergedOptions.onProgress({
                stage: 'complete',
                percent: 100,
                message: 'Generated test EPG data',
                details: { type: 'test' }
            });
            return createTestEpgSource(100, mergedOptions);
        }
        
        // Create a unique ID for this source based on URL
        const sourceId = crypto.createHash('md5').update(url).digest('hex');
        
        // Define cache locations
        const cachePath = path.join(__dirname, '../../cache');
        const chunkPath = path.join(cachePath, sourceId.replace(/[^a-z0-9]/gi, '_').toLowerCase());
        
        // Ensure cache directories exist
        if (!fs.existsSync(cachePath)) {
            logger.info(`Creating EPG cache directory: ${cachePath}`);
            fs.mkdirSync(cachePath, { recursive: true });
        }
        
        // Check for cached EPG data that's still valid
        if (!mergedOptions.forceRefresh) {
            try {
                // Check for metadata cache file
                const metadataFile = path.join(cachePath, `${sourceId}_metadata.json`);
                const channelsFile = path.join(cachePath, `${sourceId}_channels.json`);
                
                if (fs.existsSync(metadataFile) && fs.existsSync(channelsFile)) {
                    // Read metadata to check cache freshness
                    const metadata = JSON.parse(fs.readFileSync(metadataFile, 'utf8'));
                    const lastUpdated = new Date(metadata.lastUpdated || 0);
                    const cacheAge = Date.now() - lastUpdated.getTime();
                    const cacheTtlMs = 24 * 60 * 60 * 1000; // 24 hours default
                    
                    if (cacheAge < cacheTtlMs) {
                        logger.info(`Using cached EPG data for ${url}, age: ${Math.round(cacheAge / 1000 / 60)} minutes`);
                        
                        mergedOptions.onProgress({
                            stage: 'cache',
                            percent: 10,
                            message: 'Found valid cached EPG data',
                            details: {
                                cacheAge: Math.round(cacheAge / 1000 / 60),
                                lastUpdated: metadata.lastUpdated
                            }
                        });
                        
                        // Read cached channels
                        const channels = JSON.parse(fs.readFileSync(channelsFile, 'utf8'));
                        
                        // Filter channels if a limit is specified
                        let filteredChannels = channels;
                        if (mergedOptions.maxChannelsToProcess > 0 && channels.length > mergedOptions.maxChannelsToProcess) {
                            logger.info(`Limiting channels to ${mergedOptions.maxChannelsToProcess} from ${channels.length}`);
                            filteredChannels = channels.slice(0, mergedOptions.maxChannelsToProcess);
                            
                            mergedOptions.onProgress({
                                stage: 'limiting',
                                percent: 80,
                                message: `Limiting to ${mergedOptions.maxChannelsToProcess} channels`,
                                details: {
                                    originalCount: channels.length,
                                    limitedCount: filteredChannels.length
                                }
                            });
                        }
                        
                        mergedOptions.onProgress({
                            stage: 'complete',
                            percent: 100,
                            message: `Loaded ${filteredChannels.length} channels from cache`,
                            details: {
                                channelCount: filteredChannels.length,
                                fromCache: true
                            }
                        });
                        
                        return {
                            url,
                            channels: filteredChannels,
                            lastUpdated: metadata.lastUpdated,
                            fromCache: true,
                            cached: true,
                            success: true
                        };
                    } else {
                        logger.info(`Cached EPG data for ${url} has expired (${Math.round(cacheAge / 1000 / 60)} minutes old)`);
                    }
                }
            } catch (cacheError) {
                logger.warn(`Error reading cached EPG data: ${cacheError.message}`);
            }
        }
        
        // If we got here, we need to fetch the EPG data
        mergedOptions.onProgress({
            stage: 'downloading',
            percent: 20,
            message: `Downloading EPG data from ${url}`,
            details: { url }
        });
        
        // Use the streaming parser to handle the EPG data
        const result = await parseEPG(url, {
            maxChannelsToProcess: mergedOptions.maxChannelsToProcess,
            onProgress: (progress) => {
                // Transform progress to include overall context
                const overallPercent = 20 + (progress.percent || 0) * 0.75; // 20-95%
                mergedOptions.onProgress({
                    stage: progress.stage || 'processing',
                    percent: Math.min(95, Math.round(overallPercent)),
                    message: progress.message || `Processing EPG data from ${url}`,
                    details: {
                        ...progress.details,
                        url
                    }
                });
            }
        });
        
        if (!result || !result.channels) {
            throw new Error(`Failed to parse EPG data from ${url}`);
        }
        
        // Filter channels if a limit is specified
        let filteredChannels = result.channels;
        if (mergedOptions.maxChannelsToProcess > 0 && result.channels.length > mergedOptions.maxChannelsToProcess) {
            logger.info(`Limiting channels to ${mergedOptions.maxChannelsToProcess} from ${result.channels.length}`);
            filteredChannels = result.channels.slice(0, mergedOptions.maxChannelsToProcess);
            
            mergedOptions.onProgress({
                stage: 'limiting',
                percent: 92,
                message: `Limiting to ${mergedOptions.maxChannelsToProcess} channels`,
                details: {
                    originalCount: result.channels.length,
                    limitedCount: filteredChannels.length
                }
            });
        }
        
        // Cache the parsed data
        try {
            // Ensure the chunks directory exists
            if (!fs.existsSync(chunkPath)) {
                fs.mkdirSync(chunkPath, { recursive: true });
            }

            // Calculate total program count from the result. parseEpgStream
            // reports totalPrograms directly (it no longer returns a flat
            // `programs` array — see epgStreamParser); the programMap sums are
            // the fallback for the Xtream/cached shapes.
            let totalPrograms = result.totalPrograms || 0;
            if (!totalPrograms && result.programMap) {
                // If programMap exists, count all programs across all channels
                if (result.programMap instanceof Map) {
                    totalPrograms = Array.from(result.programMap.values()).reduce((sum, programs) => sum + (Array.isArray(programs) ? programs.length : 0), 0);
                } else {
                    totalPrograms = Object.values(result.programMap).reduce((sum, programs) => sum + (Array.isArray(programs) ? programs.length : 0), 0);
                }
            }

            // Create metadata
            const metadata = {
                url,
                lastUpdated: new Date().toISOString(),
                channelCount: filteredChannels.length,
                programCount: totalPrograms
            };
            
            // Write metadata file
            fs.writeFileSync(
                path.join(cachePath, `${sourceId}_metadata.json`),
                JSON.stringify(metadata, null, 2)
            );
            
            // Write channels file
            fs.writeFileSync(
                path.join(cachePath, `${sourceId}_channels.json`),
                JSON.stringify(filteredChannels, null, 2)
            );
            
            logger.info(`Cached EPG data for ${url} with ${filteredChannels.length} channels and ${totalPrograms} programs`);
        } catch (cacheError) {
            logger.warn(`Error caching EPG data: ${cacheError.message}`);
        }

        // Calculate total programs for return value (may be different from cache if already calculated above)
        let returnTotalPrograms = result.totalPrograms || 0;
        if (!returnTotalPrograms && result.programMap) {
            if (result.programMap instanceof Map) {
                returnTotalPrograms = Array.from(result.programMap.values()).reduce((sum, programs) => sum + (Array.isArray(programs) ? programs.length : 0), 0);
            } else {
                returnTotalPrograms = Object.values(result.programMap).reduce((sum, programs) => sum + (Array.isArray(programs) ? programs.length : 0), 0);
            }
        }

        mergedOptions.onProgress({
            stage: 'complete',
            percent: 100,
            message: `Successfully loaded ${filteredChannels.length} channels and ${returnTotalPrograms} programs from ${url}`,
            details: {
                channelCount: filteredChannels.length,
                programCount: returnTotalPrograms,
                url,
                fromCache: false
            }
        });

        return {
            url,
            channels: filteredChannels,
            programMap: result.programMap || {},
            totalPrograms: returnTotalPrograms,
            lastUpdated: new Date().toISOString(),
            fromCache: false,
            success: true
        };
    } catch (error) {
        logger.error(`Error loading EPG from ${url}: ${error.message}`);
        
        mergedOptions.onProgress({
            stage: 'error',
            percent: 0,
            message: `Error: ${error.message}`,
            details: {
                error: error.message,
                url
            }
        });
        
        return {
            url,
            error: error.message,
            channels: [],
            success: false
        };
    }
}

/**
 * Parse EPG data from a URL or file
 * @param {string} source - URL or file path to parse
 * @param {Object} options - Parsing options
 * @param {number} [options.maxChannelsToProcess=0] - Maximum channels to process (0 = unlimited)
 * @param {Function} [options.onProgress] - Progress callback function
 * @returns {Promise<Object>} - Object containing parsed EPG data
 */
async function parseEPG(source, options = {}) {
    const zlib = require('zlib');
    const fs = require('fs');
    const fetch = require('node-fetch');
    const xml2js = require('xml2js');
    const path = require('path');
    const { getCachePath } = require('../../utils/cacheUtils');
    const epgStreamParser = require('../../utils/epgStreamParser');
    
    // Default options
    const defaultOptions = {
        forceRefresh: false,
        maxChannelsToProcess: 0, // 0 means no limit
        onProgress: (progress) => {
            logger.debug(`Progress update: ${JSON.stringify(progress)}`);
        }
    };
    
    const mergedOptions = { ...defaultOptions, ...options };
    
    try {
        logger.info(`Parsing EPG data from ${source}`);
        
        // Load constants for XML size limits
        const constants = require('../../config/constants');
        const MAX_XML_SIZE = (constants.XML_MAX_SIZE_MB || 500) * 1024 * 1024; // Default to 500MB if not set
        
        // Report starting progress
        mergedOptions.onProgress({
            stage: 'start',
            percent: 0,
            message: `Starting EPG parse from ${source}`,
            details: { source }
        });
        
        // Check if source is a URL or file
        const isUrl = source.startsWith('http://') || source.startsWith('https://');
        
        // Use streaming approach for all parsing to avoid memory issues
        if (isUrl) {
            // Download from URL with streaming approach
            mergedOptions.onProgress({
                stage: 'download',
                percent: 5,
                message: `Downloading EPG data from ${source}`,
                details: { source }
            });
            
            // Check if the URL ends with .gz to determine if it's gzipped
            const isGzipped = source.toLowerCase().endsWith('.gz');
            
            // Use streaming download and parse
            return await epgStreamParser.downloadAndParseEpg(source, progress => {
                // Map the progress from epgStreamParser to our format
                mergedOptions.onProgress({
                    stage: progress.stage || 'download',
                    percent: progress.percent || 10,
                    message: progress.message || 'Downloading and parsing EPG data',
                    details: { ...progress.details, source }
                });
            });
        } else {
            // Read from file system with streaming approach
            mergedOptions.onProgress({
                stage: 'read',
                percent: 5,
                message: `Reading EPG data from file: ${source}`,
                details: { source }
            });
            
            // Check if file exists
            if (!fs.existsSync(source)) {
                throw new Error(`EPG file not found: ${source}`);
            }
            
            // Check if file is gzipped
            const isGzipped = source.toLowerCase().endsWith('.gz');
            
            // Use streaming parse directly from file
            return await epgStreamParser.parseEpgStream(source, isGzipped);
        }
    } catch (error) {
        logger.error(`Error parsing EPG data from ${source}: ${error.message}`);
        throw error;
    }
}

module.exports = {
    loadAllExternalEPGs,
    loadSingleEpgSource,
    parseEPG
};
