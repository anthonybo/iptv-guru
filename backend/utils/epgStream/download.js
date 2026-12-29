/** Downloads an XMLTV source to a temporary file and parses it. */
const fs = require('fs');
const path = require('path');
const https = require('https');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const logger = require('../../config/logger');
const constants = require('../../config/constants');
const { CACHE_DIR } = constants;
const { parseEpgStream } = require('./parse');

/**
 * Create a temporary file for saving downloaded content
 * @returns {Object} Object with file path and write stream
 */
function createTempFile() {
    const tempDir = path.join(CACHE_DIR, 'temp');
    
    // Ensure temp directory exists
    if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
    }
    
    // Create a unique filename
    const tempFile = path.join(tempDir, `epg_${Date.now()}_${Math.floor(Math.random() * 10000)}.xml`);
    const writeStream = fs.createWriteStream(tempFile);
    
    return { path: tempFile, writeStream };
}

/**
 * Download and parse an EPG file using streaming
 * @param {string} url - URL of the EPG file
 * @param {Function} progressCallback - Callback for progress updates
 * @returns {Promise<Object>} Parsed EPG data
 */
async function downloadAndParseEpg(url, progressCallback = null) {
    const fetch = require('node-fetch');
    const logger = require('../../config/logger');
    let AbortControllerImpl = globalThis.AbortController;
    if (!AbortControllerImpl) {
        AbortControllerImpl = require('abort-controller');
    }

    const insecureHosts = constants.INSECURE_EPG_SOURCES || [];
    let httpsAgent;
    if (insecureHosts.some((host) => host && url.includes(host))) {
        httpsAgent = new https.Agent({ rejectUnauthorized: false });
        logger.warn(`Skipping TLS verification for ${url}`);
    }
    
    let tempFile = null;

    try {
        // Start download
        logger.info(`Starting streaming download of ${url}`);
        
        if (progressCallback) {
            progressCallback({
                stage: 'download_start',
                percent: 5,
                message: `Starting download of EPG data from ${url}`,
                details: { url }
            });
        }
        
        // Create temp file for storing download
        tempFile = createTempFile();
        
        // Detect if URL ends with .gz to determine if gzipped
        const isGzipped = url.toLowerCase().endsWith('.gz');
        
        // Create abort controller with a long timeout
        const controller = new AbortControllerImpl();
        const timeout = setTimeout(() => {
            controller.abort();
            logger.error(`Download timeout for ${url} after ${constants.STREAM_TIMEOUT || 180000}ms`);
        }, constants.STREAM_TIMEOUT || 180000); // 3 minute timeout
        
        // Fetch the file with streaming
        const response = await fetch(url, {
            headers: {
                'User-Agent': 'EPG-Matcher/1.0',
                'Accept': 'application/xml, text/xml, */*',
                'Accept-Encoding': 'gzip, deflate'
            },
            signal: controller.signal,
            compress: true, // Allow automatic compression handling
            agent: httpsAgent
        });
        
        // Clear timeout as fetch completed
        clearTimeout(timeout);
        
        if (!response.ok) {
            throw new Error(`HTTP error ${response.status}: ${response.statusText}`);
        }
        
        // Check content type and encoding to better detect compression
        const contentType = response.headers.get('content-type') || '';
        const contentEncoding = response.headers.get('content-encoding') || '';
        
        // Update gzip detection logic
        const isActuallyGzipped = isGzipped || 
            contentEncoding.includes('gzip') || 
            contentType.includes('gzip') ||
            contentType.includes('application/x-gzip');
            
        logger.info(`Detected ${isActuallyGzipped ? 'gzipped' : 'uncompressed'} EPG data, content-encoding: ${contentEncoding}, content-type: ${contentType}`);
        
        // Check for content-length header
        const contentLength = response.headers.get('content-length');
        let totalSize = contentLength ? parseInt(contentLength, 10) : 0;
        let downloadedSize = 0;
        let lastReportedProgress = Date.now();
        let lastReportedPercent = 0;
        
        // Create a transform stream to track download progress with better error handling
        const progressTracker = new Transform({
            highWaterMark: 64 * 1024, // Increase buffer size
            transform(chunk, encoding, callback) {
                try {
                    // Update downloaded size
                    downloadedSize += chunk.length;
                    
                    // Calculate progress percentage
                    const percent = totalSize > 0 ? Math.floor((downloadedSize / totalSize) * 100) : -1;
                    const now = Date.now();
                    
                    // Report progress every 5% or every 3 seconds, whichever comes first
                    if (percent >= lastReportedPercent + 5 || now - lastReportedProgress > 3000) {
                        lastReportedProgress = now;
                        lastReportedPercent = percent;
                        
                        // Human-readable sizes
                        const downloadedMB = (downloadedSize / (1024 * 1024)).toFixed(2);
                        const totalMB = totalSize > 0 ? (totalSize / (1024 * 1024)).toFixed(2) : 'unknown';
                        
                        if (progressCallback) {
                            progressCallback({
                                stage: 'downloading',
                                percent: Math.min(5 + Math.floor((percent > 0 ? percent : downloadedSize / (10 * 1024 * 1024)) * 0.25), 30),
                                message: percent > 0 
                                    ? `Downloading EPG data: ${downloadedMB}MB / ${totalMB}MB (${percent}%)`
                                    : `Downloading EPG data: ${downloadedMB}MB (size unknown)`,
                                details: { 
                                    downloadedSize, 
                                    totalSize,
                                    percent,
                                    isGzipped: isActuallyGzipped
                                }
                            });
                        }
                    }
                    
                    // Pass the chunk through
                    callback(null, chunk);
                } catch (error) {
                    logger.error(`Error in progress tracker: ${error.message}`);
                    callback(error);
                }
            }
        });
        
        try {
            // Set up the download pipeline with improved buffer size and error handling
            logger.info(`Starting download pipeline for ${url}, gzipped: ${isActuallyGzipped}`);
            
            // Force garbage collection before large operation if available
            if (global.gc) {
                try {
                    global.gc();
                    logger.debug('Forced garbage collection before download');
                } catch (gcError) {
                    logger.warn(`Failed to force garbage collection: ${gcError.message}`);
                }
            }
            
            // Write directly to temp file regardless of compression
            // The parseEpgStream function will handle decompression based on isGzipped flag
            await pipeline(
                response.body,
                progressTracker,
                tempFile.writeStream
            );
            
            logger.info(`Download complete: ${(downloadedSize / (1024 * 1024)).toFixed(2)}MB in ${((Date.now() - lastReportedProgress) / 1000).toFixed(1)}s (${(downloadedSize / (Date.now() - lastReportedProgress) * 1000 / (1024 * 1024)).toFixed(2)} MB/s)`);
        } catch (pipelineError) {
            logger.error(`Error in download pipeline: ${pipelineError.message}`, { stack: pipelineError.stack });
            throw pipelineError;
        }
        
        // Report download complete
        if (progressCallback) {
            progressCallback({
                stage: 'download_complete',
                percent: 30,
                message: `Download complete, parsing EPG data`,
                details: { 
                    downloadedSize,
                    totalSize: totalSize || downloadedSize,
                    filePath: tempFile.path,
                    isGzipped: isActuallyGzipped
                }
            });
        }
        
        logger.info(`Download complete, parsing EPG data from ${tempFile.path}`);

        const gzipRecoverableError = /(incorrect header check|invalid stored block lengths|unexpected end of file)/i;
        let result;
        try {
            // Now parse the downloaded file using streaming
            result = await parseEpgStream(tempFile.path, isActuallyGzipped, (parseProgress) => {
                if (progressCallback) {
                    const progressData = parseProgress || {};
                    // Map parse progress to overall progress (30-95%)
                    const scaledPercent = 30 + Math.floor((progressData.percent || 0) * 0.65);

                    progressCallback({
                        ...progressData,
                        percent: Math.min(scaledPercent, 95)
                    });
                }
            });
        } catch (parseError) {
            if (isActuallyGzipped && gzipRecoverableError.test(parseError.message || '')) {
                logger.warn(`Failed to parse ${url} as gzip (${parseError.message}). Retrying as plain XML.`);
                result = await parseEpgStream(tempFile.path, false, (parseProgress) => {
                    if (progressCallback) {
                        const progressData = parseProgress || {};
                        const scaledPercent = 30 + Math.floor((progressData.percent || 0) * 0.65);

                        progressCallback({
                            ...progressData,
                            percent: Math.min(scaledPercent, 95),
                            message: `Retrying parse without gzip: ${progressData.message || ''}`.trim()
                        });
                    }
                });
            } else {
                throw parseError;
            }
        }

        // Report completion
        if (progressCallback) {
            // Total program count. parseEpgStream reports this directly now; the
            // programMap sums below stay as a fallback for any other shape.
            let programCount = result.totalPrograms || 0;
            if (!programCount && result.programMap) {
                // If it's already an object (from Object.fromEntries)
                if (typeof result.programMap === 'object' && !Array.isArray(result.programMap) && !(result.programMap instanceof Map)) {
                    programCount = Object.values(result.programMap).reduce((sum, programs) => sum + (Array.isArray(programs) ? programs.length : 0), 0);
                }
                // If it's still a Map
                else if (result.programMap instanceof Map) {
                    programCount = Array.from(result.programMap.values()).reduce((sum, programs) => sum + (Array.isArray(programs) ? programs.length : 0), 0);
                }
            }

            progressCallback({
                stage: 'complete',
                percent: 100,
                message: `Parsing complete. Found ${result.channels.length} channels and ${programCount} programs`,
                details: {
                    channelCount: result.channels.length,
                    programCount,
                    isGzipped: isActuallyGzipped,
                    url
                }
            });
        }

        // Clean up temp file
        try {
            fs.unlinkSync(tempFile.path);
            logger.debug(`Removed temporary file: ${tempFile.path}`);
        } catch (cleanupError) {
            logger.warn(`Failed to clean up temporary file: ${cleanupError.message}`);
        }

        return result;
    } catch (error) {
        logger.error(`Failed to download and parse EPG: ${error.message}`, { 
            stack: error.stack,
            url
        });

        try {
            if (tempFile && tempFile.path && fs.existsSync(tempFile.path)) {
                fs.unlinkSync(tempFile.path);
            }
        } catch (_) {}
        
        if (progressCallback) {
            progressCallback({
                stage: 'error',
                percent: 0,
                message: `Error: ${error.message}`,
                details: { 
                    error: error.message,
                    url
                }
            });
        }
        
        throw error;
    }
}

module.exports = {
    downloadAndParseEpg
};
