const sax = require('sax');
const fs = require('fs');
const logger = require('../../../config/logger');
const { parseXMLTVTimestamp } = require('./timestamp');

const BATCH_SIZE = 5000; // Insert channels every 5000 for speed
const PROGRESS_INTERVAL_MS = 2000; // Report every 2 seconds

/**
 * Parse XMLTV file in SINGLE PASS - Parse channels AND programs together
 * SAX event handlers CANNOT be async, so we collect everything then insert at end
 *
 * @param {string} filePath - Path to XMLTV file (may be gzipped)
 * @param {string} sourceId - EPG source ID
 * @param {Function} onProgress - Optional progress callback
 * @param {Object} dbService - Database service for batched inserts
 * @returns {Promise<Object>} Object with channelCount and programCount
 */
async function parseSinglePass(filePath, sourceId, onProgress = null, dbService = null) {
  return new Promise((resolve, reject) => {
    const channels = [];
    const programBuffer = [];
    let currentChannel = null;
    let currentProgram = null;
    let currentElement = '';
    let lastProgressTime = Date.now();
    let skippedProgramCount = 0;
    let totalProgramsInserted = 0;
    let channelsInserted = false; // Track if we've inserted channels yet

    // Async queue for program insertions
    let activeInsertions = 0;
    const MAX_CONCURRENT_INSERTS = 3;
    const insertionPromises = [];

    // Circuit breaker for SAX errors (see parseSinglePassStreaming
    // for rationale — same protection against malformed input that
    // would otherwise spin the parser forever).
    let saxErrorCount = 0;
    const MAX_SAX_ERRORS = 1000;
    let aborted = false;

    // Create SAX parser (strict mode)
    const parser = sax.createStream(true, {
      trim: true,
      normalize: true,
      lowercase: true
    });

    // Handle opening tags
    parser.on('opentag', (node) => {
      currentElement = node.name;

      if (node.name === 'channel') {
        currentChannel = {
          id: node.attributes.id || '',
          sourceId: sourceId,
          name: '',
          icon: '',
          languageCode: null,
          categoriesCSV: null
        };
      } else if (currentChannel && node.name === 'icon' && node.attributes.src) {
        currentChannel.icon = node.attributes.src;
      } else if (node.name === 'programme') {
        currentProgram = {
          id: '',
          channelId: node.attributes.channel || '',
          sourceId: sourceId,
          title: '',
          description: null,
          start: parseXMLTVTimestamp(node.attributes.start),
          stop: parseXMLTVTimestamp(node.attributes.stop),
          categories: []
        };
      }
    });

    // Handle text content
    parser.on('text', (text) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      if (currentChannel && currentElement === 'display-name') {
        if (!currentChannel.name) {
          currentChannel.name = trimmed;
        }
      } else if (currentProgram) {
        switch (currentElement) {
          case 'title':
            currentProgram.title = trimmed;
            break;
          case 'desc':
            currentProgram.description = trimmed;
            break;
          case 'category':
            currentProgram.categories.push(trimmed);
            break;
        }
      }
    });

    // Handle closing tags - MUST BE SYNCHRONOUS
    parser.on('closetag', async (tagName) => {
      if (tagName === 'channel' && currentChannel) {
        if (currentChannel.id && currentChannel.name) {
          channels.push(currentChannel);

          // DO NOT insert channels during parsing - wait until end to deduplicate and insert ALL channels first
          // This prevents foreign key violations when programs reference channels that aren't in the DB yet

          // Progress every 1000 channels OR every 2 seconds
          const now = Date.now();
          const shouldReport = (channels.length % 1000 === 0) || (now - lastProgressTime >= PROGRESS_INTERVAL_MS);
          if (shouldReport) {
            const totalParsed = totalProgramsInserted + programBuffer.length;
            const msg = `Parsed ${channels.length.toLocaleString()} channels, ${totalParsed.toLocaleString()} programs...`;
            logger.info(`[XMLTV Parser] ${msg}`);
            if (onProgress) onProgress(msg);
            lastProgressTime = now;
          }
        }
        currentChannel = null;
      } else if (tagName === 'programme' && currentProgram) {
        // Validate program
        if (currentProgram.title && currentProgram.title.trim()) {
          currentProgram.id = `${currentProgram.channelId}_${currentProgram.start.getTime()}_${currentProgram.stop.getTime()}`;
          programBuffer.push(currentProgram);

          // Programs will be inserted AFTER parsing is complete and ALL channels are in the database
          // This prevents foreign key constraint violations

          // Progress every 5000 programs OR every 2 seconds
          const now = Date.now();
          const totalParsed = totalProgramsInserted + programBuffer.length;
          const shouldReport = (totalParsed % 5000 === 0) || (now - lastProgressTime >= PROGRESS_INTERVAL_MS);
          if (shouldReport) {
            const msg = `Parsed ${channels.length.toLocaleString()} channels, ${totalParsed.toLocaleString()} programs...`;
            logger.info(`[XMLTV Parser] ${msg}`);
            if (onProgress) onProgress(msg);
            lastProgressTime = now;
          }
        } else {
          skippedProgramCount++;
        }
        currentProgram = null;
      }
      currentElement = '';
    });

    // Handle parser errors
    parser.on('error', (error) => {
      saxErrorCount += 1;
      if (saxErrorCount > MAX_SAX_ERRORS) {
        if (!aborted) {
          aborted = true;
          reject(new Error(
            `[XMLTV Parser] Aborting after ${saxErrorCount} SAX errors — input is too malformed to recover`
          ));
        }
        return;
      }
      logger.warn(`[XMLTV Parser] SAX error #${saxErrorCount} (continuing): ${error.message}`);
      // SAX error recovery: `.error` and `.resume()` live on the
      // inner SAXParser, NOT on the SAXStream wrapper we get from
      // sax.createStream(). Calling them on the stream throws
      // "resume is not a function" and crashes the whole backend —
      // which is exactly what was happening on malformed XMLTV like
      // "Unclosed root tag". Guard the access in case _parser was
      // detached (e.g. after stream end).
      if (parser._parser) {
        parser._parser.error = null;
        if (typeof parser._parser.resume === 'function') {
          parser._parser.resume();
        }
      }
    });

    // Handle end of parsing - channels parsed, now start inserting
    parser.on('end', async () => {
      try {
        logger.info(`[XMLTV Parser] Parsing complete: ${channels.length} channels, ${totalProgramsInserted + programBuffer.length} programs extracted (${skippedProgramCount} programs skipped)`);

        // Deduplicate channels
        const channelMap = new Map();
        let duplicateChannelCount = 0;
        for (const channel of channels) {
          if (!channelMap.has(channel.id)) {
            channelMap.set(channel.id, channel);
          } else {
            duplicateChannelCount++;
          }
        }
        const uniqueChannels = Array.from(channelMap.values());

        if (duplicateChannelCount > 0) {
          logger.warn(`[XMLTV Parser] Found ${duplicateChannelCount} duplicate channels, keeping first occurrence`);
        }

        // CRITICAL: Insert channels FIRST before programs (foreign key constraint)
        if (dbService && uniqueChannels.length > 0) {
          if (onProgress) onProgress(`Inserting ${uniqueChannels.length.toLocaleString()} channels into database...`);
          for (let i = 0; i < uniqueChannels.length; i += BATCH_SIZE) {
            const batch = uniqueChannels.slice(i, i + BATCH_SIZE);
            await dbService.saveChannels(batch);
            const msg = `Inserted ${Math.min(i + BATCH_SIZE, uniqueChannels.length).toLocaleString()} / ${uniqueChannels.length.toLocaleString()} channels`;
            logger.info(`[XMLTV Parser] ${msg}`);
            if (onProgress) onProgress(msg);
          }
        }

        // NOW mark channels as inserted so program queue can start
        channelsInserted = true;
        logger.info(`[XMLTV Parser] Channels inserted, starting queued program insertions...`);

        // Filter to valid programs and queue remaining batches
        const validChannelIds = new Set(uniqueChannels.map(c => c.id));
        const validPrograms = programBuffer.filter(p => validChannelIds.has(p.channelId));
        const orphanedPrograms = programBuffer.length - validPrograms.length;

        if (orphanedPrograms > 0) {
          logger.warn(`[XMLTV Parser] Skipped ${orphanedPrograms} programs with invalid channel IDs`);
        }

        // Queue up remaining programs in batches
        if (dbService && validPrograms.length > 0) {
          logger.info(`[XMLTV Parser] Queueing ${validPrograms.length.toLocaleString()} remaining programs for insertion...`);

          for (let i = 0; i < validPrograms.length; i += 10000) {
            const batch = validPrograms.slice(i, i + 10000);

            // Wait if queue is full
            while (activeInsertions >= MAX_CONCURRENT_INSERTS) {
              await new Promise(resolve => setTimeout(resolve, 100));
            }

            activeInsertions++;
            const insertionPromise = (async () => {
              try {
                await dbService.savePrograms(batch);
                totalProgramsInserted += batch.length;
                const msg = `Inserted ${totalProgramsInserted.toLocaleString()} / ${validPrograms.length.toLocaleString()} programs`;
                logger.info(`[XMLTV Parser] ${msg}`);
                if (onProgress) onProgress(msg);
              } catch (err) {
                logger.error(`[XMLTV Parser] Error inserting program batch: ${err.message}`);
                throw err;
              } finally {
                activeInsertions--;
              }
            })();

            insertionPromises.push(insertionPromise);
          }
        }

        // Wait for all queued insertions to complete
        logger.info(`[XMLTV Parser] Waiting for ${insertionPromises.length} queued insertions to complete...`);
        await Promise.all(insertionPromises);
        logger.info(`[XMLTV Parser] All program insertions complete`);


        const finalMsg = `Completed: ${uniqueChannels.length} channels, ${totalProgramsInserted} programs`;
        logger.info(`[XMLTV Parser] ${finalMsg}`);
        if (onProgress) onProgress(finalMsg);

        resolve({
          channelCount: uniqueChannels.length,
          programCount: totalProgramsInserted
        });
      } catch (err) {
        reject(err);
      }
    });

    // Create read stream (file is already decompressed by downloader)
    fs.createReadStream(filePath).pipe(parser);
  });
}

module.exports = {
  parseSinglePass
};
