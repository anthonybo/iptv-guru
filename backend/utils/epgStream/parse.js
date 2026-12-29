/** Parses an XMLTV file into memory. Limits: see the notes inside. */
const fs = require('fs');
const zlib = require('zlib');
const saxjs = require('sax');
const logger = require('../../config/logger');
const constants = require('../../config/constants');

/**
 * Parse EPG XML in a streaming manner to handle very large files
 * @param {string} filePath - Path to the XML file
 * @param {boolean} isGzipped - Whether the file is gzipped
 * @param {Function} progressCallback - Optional callback for progress updates
 * @returns {Promise<Object>} Parsed EPG data
 */
async function parseEpgStream(filePath, isGzipped = false, progressCallback = null) {
    return new Promise((resolve, reject) => {
        // Track start time for performance monitoring
        const startTime = Date.now();
        
        // Initialize data structures for efficient processing.
        //
        // NOTE: despite the name, this parser streams the *file* but buffers the
        // whole *result*. Everything below stays resident until the caller drops
        // it. For large feeds prefer xmltvParser.parseSinglePassStreaming, which
        // flushes to Postgres in batches and stays flat regardless of feed size.
        // MAX_IN_MEMORY_PROGRAMS (below) is the guard rail that keeps this path
        // from quietly eating multiple GB.
        //
        // There is deliberately no flat `programs` array here. It used to exist
        // alongside programMap, holding a second reference to all 2.68M
        // programme objects of a big feed, and every consumer only ever read
        // its `.length` — they all fall through to programMap otherwise.
        const results = {
            channels: [],
            channelMap: new Map(),
            programMap: new Map()
        };
        let totalPrograms = 0;

        // Hard ceiling on buffered programmes. Without it a wide feed
        // (epg_ripper_ALL_SOURCES1 → 2.68M programmes) silently grew the heap
        // past 4GB. Failing loudly and cheaply is far better than a balloon
        // that no GC can reclaim, and it points the caller at the right path.
        const maxInMemoryPrograms = constants.MAX_IN_MEMORY_PROGRAMS || 400000;
        
        // Create a read stream from the file
        const fileStream = fs.createReadStream(filePath, {
            highWaterMark: constants.STREAM_PARSER_BUFFER_SIZE || 16 * 1024 // Configurable buffer size
        });

        const cleanupStreams = () => {
            fileStream.off('error', handleStreamError);
            if (gunzipStream) {
                gunzipStream.off('error', handleStreamError);
            }
        };

        let hasErrored = false;
        const handleStreamError = (err) => {
            if (hasErrored) {
                return;
            }
            hasErrored = true;
            cleanupStreams();
            try {
                fileStream.destroy();
            } catch (_) {}
            if (gunzipStream) {
                try {
                    gunzipStream.destroy();
                } catch (_) {}
            }
            logger.error(`Stream error while reading ${filePath}: ${err.message}`);
            reject(err);
        };

        fileStream.on('error', handleStreamError);

        // If gzipped, pipe through zlib decompression
        let readStream = fileStream;
        let gunzipStream = null;
        if (isGzipped) {
            gunzipStream = zlib.createGunzip({
                chunkSize: constants.STREAM_PARSER_BUFFER_SIZE || 16 * 1024
            });
            gunzipStream.on('error', handleStreamError);
            readStream = fileStream.pipe(gunzipStream);
        }
        
        // SAX parser configuration
        const parser = saxjs.createStream(constants.STREAM_PARSER_NORMALIZE !== undefined ? 
            constants.STREAM_PARSER_NORMALIZE : false, {
            trim: true,
            position: false // Don't track position to save memory
        });
        
        // Keep track of current parsing state
        let currentChannel = null;
        let currentProgram = null;
        let currentTag = null;
        let currentCData = '';
        let textBuffer = '';
        
        // Keep track of stats for performance monitoring and progress reporting
        let channelCount = 0;
        let programCount = 0;
        let lastReportedProgress = 0;
        
        // Process batches to avoid memory spikes
        const batchSize = constants.STREAM_PARSER_BATCH_SIZE || 1000;
        let pendingPrograms = [];
        
        // Helper function to fragment and safely process very large text strings
        const processLargeText = (text, maxLength = 512 * 1024) => { // Reduce max length to 512KB
            if (!text) return '';
            if (text.length <= maxLength) return text;
            
            // Log a warning for very large text content
            logger.warn(`Found very large text content (${text.length} bytes), truncating to prevent memory issues`);
            
            // For extremely large strings, just truncate instead of trying to chunk
            if (text.length > 10 * maxLength) {
                logger.warn(`Text content is extremely large (${text.length} bytes), hard truncating to ${maxLength} bytes`);
                return text.slice(0, maxLength) + '...';
            }
            
            try {
                // Fragment large text into smaller chunks
                const chunks = [];
                for (let i = 0; i < text.length; i += maxLength) {
                    chunks.push(text.slice(i, i + maxLength));
                }
                
                // Join the chunks back together, limiting to the first 3 chunks
                if (chunks.length > 3) {
                    logger.warn(`Truncating very large XML text content from ${text.length} to ${3 * maxLength} characters`);
                    return chunks.slice(0, 3).join('') + '...';
                }
                
                return chunks.join('');
            } catch (error) {
                logger.error(`Error processing large text: ${error.message}`);
                return text.slice(0, maxLength) + '...';
            }
        };
        
        // Process an entire batch of pending programs
        const processProgramBatch = () => {
            if (pendingPrograms.length === 0) return;

            // Add programs to channel mapping
            pendingPrograms.forEach(program => {
                const channelId = program.channel || program.$?.channel;
                if (!results.programMap.has(channelId)) {
                    results.programMap.set(channelId, []);
                }

                // Add to the program array for this channel
                results.programMap.get(channelId).push(program);
                totalPrograms++;
            });

            programCount += pendingPrograms.length;
            pendingPrograms = [];

            if (totalPrograms > maxInMemoryPrograms) {
                handleStreamError(new Error(
                    `EPG feed exceeds the in-memory limit of ${maxInMemoryPrograms} programmes ` +
                    `(${totalPrograms} and counting). Ingest this source with ` +
                    `epgParserService.parseEpgSource, which streams to Postgres in batches.`
                ));
                return;
            }
            
            // Force garbage collection on a schedule to prevent memory issues
            if (programCount % (constants.FORCE_GC_AFTER_PROGRAMS || 50000) === 0 && global.gc) {
                try {
                    global.gc();
                    logger.debug(`Forced garbage collection after ${programCount} programs`);
                } catch (e) {
                    // Ignore GC errors
                }
            }
            
            // Report progress
            if (progressCallback && 
                (programCount - lastReportedProgress > 5000 || 
                Date.now() - startTime > 10000)) {
                lastReportedProgress = programCount;
                
                progressCallback({
                    stage: 'parsing',
                    percent: Math.min(35 + Math.floor((programCount / 10000) * 5), 95),
                    message: `Parsing EPG data: ${channelCount} channels and ${programCount} programs processed`,
                    details: { channelCount, programCount }
                });
            }
        };
        
        // Parse opening tags
        parser.on('opentag', (node) => {
            currentTag = node.name.toLowerCase();
            currentCData = '';
            textBuffer = '';

            if (currentTag === 'channel') {
                currentChannel = {
                    id: node.attributes?.id || node.attributes?.ID || 'unknown',
                    names: [],
                    icons: []
                };
            } else if (currentTag === 'programme') {
                currentProgram = {
                    channel: node.attributes?.channel || node.attributes?.CHANNEL || '',
                    start: node.attributes?.start || node.attributes?.START || '',
                    stop: node.attributes?.stop || node.attributes?.STOP || '',
                    titles: [],
                    descriptions: [],
                    categories: []
                };
            }
        });
        
        // Handle text content in chunks to avoid memory issues with large strings
        parser.on('text', (text) => {
            // Buffer the text content - may receive multiple chunks for large text
            textBuffer += text;
        });
        
        // Handle CDATA with safety limits for very large content
        parser.on('cdata', (cdata) => {
            currentCData = processLargeText(cdata);
        });
        
        // Parse closing tags
        parser.on('closetag', (tagName) => {
            tagName = tagName.toLowerCase();
            
            // Process any buffered text with limits for large content
            const safeText = processLargeText(textBuffer);
            
            if (tagName === 'channel') {
                const channelId = currentChannel?.id || currentChannel?.$?.id;
                if (currentChannel && channelId) {
                    results.channels.push(currentChannel);
                    results.channelMap.set(channelId, currentChannel);
                    channelCount++;
                }
                currentChannel = null;
            } else if (tagName === 'programme') {
                const programChannel = currentProgram?.channel || currentProgram?.$?.channel;
                if (currentProgram && programChannel) {
                    pendingPrograms.push(currentProgram);

                    // Process in batches to manage memory
                    if (pendingPrograms.length >= batchSize) {
                        processProgramBatch();
                    }
                }
                currentProgram = null;
            } else if (currentChannel && tagName === 'display-name') {
                if (safeText.trim()) {
                    currentChannel.names.push(safeText.trim());
                }
            } else if (currentChannel && tagName === 'icon' && currentTag === 'icon') {
                if (parser.tag && parser.tag.attributes && parser.tag.attributes.src) {
                    currentChannel.icons.push(parser.tag.attributes.src);
                }
            } else if (currentProgram && tagName === 'title') {
                const title = (currentCData || safeText).trim();
                if (title) {
                    currentProgram.titles.push(title);
                }
            } else if (currentProgram && tagName === 'desc') {
                const desc = (currentCData || safeText).trim();
                if (desc) {
                    currentProgram.descriptions.push(desc);
                }
            } else if (currentProgram && tagName === 'category') {
                const category = (currentCData || safeText).trim();
                if (category) {
                    currentProgram.categories.push(category);
                }
            }
            
            // Reset buffer after processing
            textBuffer = '';
            currentCData = '';
        });
        
        // Handle end of document
        parser.on('end', () => {
            cleanupStreams();
            // Process any remaining programs
            processProgramBatch();
            
            // Post-process channels to simplify structure
            results.channels = results.channels.map(channel => {
                const channelId = channel.id || channel.$?.id;
                return {
                    id: channelId,
                    name: channel.names[0] || '',
                    altNames: channel.names.slice(1),
                    icon: channel.icons[0] || '',
                    allNames: channel.names.join(' ')
                };
            });
            
            // Post-process programs to simplify structure and limit memory usage.
            //
            // The cap used to be a no-op: the code sliced to maxProgramsPerChannel
            // and stored the slice, then immediately overwrote that entry by
            // mapping over the *unsliced* `programs` array. MAX_PROGRAMS_PER_CHANNEL
            // was therefore never enforced, which is how a feed kept 2.68M
            // programmes resident. Slice first, then simplify the slice.
            //
            // Replacing each entry in place also lets the raw programme objects for
            // an already-processed channel become garbage immediately, instead of
            // being pinned until the whole loop finishes.
            const maxProgramsPerChannel = constants.MAX_PROGRAMS_PER_CHANNEL || 500;
            let keptPrograms = 0;
            results.programMap.forEach((programs, channelId) => {
                // Sort by start time
                programs.sort((a, b) => {
                    const aStart = a.start || a.$?.start || '';
                    const bStart = b.start || b.$?.start || '';
                    return aStart.localeCompare(bStart);
                });

                // Limit the number of programs per channel
                let kept = programs;
                if (programs.length > maxProgramsPerChannel) {
                    logger.debug(`Limiting channel ${channelId} from ${programs.length} to ${maxProgramsPerChannel} programs`);
                    kept = programs.slice(0, maxProgramsPerChannel);
                }
                keptPrograms += kept.length;

                // Simplify structure for each program
                results.programMap.set(channelId, kept.map(program => {
                    return {
                        channel: program.channel || program.$?.channel,
                        start: program.start || program.$?.start,
                        stop: program.stop || program.$?.stop,
                        title: program.titles[0] || '',
                        description: program.descriptions[0] || '',
                        category: program.categories[0] || ''
                    };
                }));
            });
            totalPrograms = keptPrograms;
            
            // Clean up temporary file if it exists
            if (filePath.includes('temp_epg_')) {
                try {
                    fs.unlinkSync(filePath);
                    logger.debug(`Removed temporary file: ${filePath}`);
                } catch (err) {
                    logger.warn(`Failed to remove temporary file ${filePath}: ${err.message}`);
                }
            }
            
            // Convert Maps back to objects for compatibility.
            //
            // No `programs` key: callers that want a count read totalPrograms, or
            // fall through to summing programMap (which every one of them already
            // did as its second branch). Emitting a flat array here meant holding
            // every programme twice for a number nobody used as anything but a
            // length.
            const finalResult = {
                channels: results.channels,
                totalPrograms,
                channelMap: Object.fromEntries(results.channelMap),
                programMap: Object.fromEntries(results.programMap)
            };

            resolve(finalResult);
        });
        
        // Handle errors
        parser.on('error', (err) => {
            logger.error(`XML parsing error: ${err.message}`);
            handleStreamError(err);
        });
        
        // Start parsing
        readStream.pipe(parser);
    });
}

module.exports = {
    parseEpgStream
};
