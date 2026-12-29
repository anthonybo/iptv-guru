const sax = require('sax');
const fs = require('fs');
const logger = require('../../../config/logger');
const { parseXMLTVTimestamp } = require('./timestamp');

const PROGRESS_INTERVAL_MS = 2000; // Report every 2 seconds

/**
 * Parse XMLTV file in STREAMING single pass — flushes channels and programs to
 * DB as they are parsed, using SAX pause/resume for backpressure.
 *
 * Why this exists: the legacy parseSinglePass accumulates every channel and
 * program into in-memory arrays before any DB write, which OOM'd on large EPG
 * sources (e.g. 422K programs ≈ 200MB per source). This variant bounds peak
 * memory to roughly PROGRAM_BATCH_SIZE * 2 regardless of file size, exploiting
 * the XMLTV spec guarantee that all <channel> elements precede all <programme>
 * elements — so channels can be flushed on the first <programme> without
 * breaking the epg_programs.channel_id FK.
 *
 * @param {string} filePath - Path to XMLTV file (downloader has already gunzipped)
 * @param {string} sourceId - EPG source ID
 * @param {Function} onProgress - Optional progress callback
 * @param {Object} dbService - Database service (must expose saveChannels/savePrograms)
 * @returns {Promise<Object>} { channelCount, programCount }
 */
async function parseSinglePassStreaming(filePath, sourceId, onProgress = null, dbService = null) {
  if (!dbService) {
    throw new Error('[XMLTV Parser] parseSinglePassStreaming requires a dbService');
  }

  const PROGRAM_BATCH_SIZE = 10000;
  const MAX_ACTIVE_WRITES = 2;

  return new Promise((resolve, reject) => {
    const pendingChannels = [];
    const channelIdSet = new Set();
    let programBatch = [];

    let currentChannel = null;
    let currentProgram = null;
    let currentElement = '';

    let channelsFlushed = false;
    let flushingChannels = null; // promise while the one-time channel flush is in flight
    let activeWrites = 0;
    let pausedForBackpressure = false;
    let endedSignal = false;

    let totalChannels = 0;
    let totalPrograms = 0;
    let skippedPrograms = 0;
    let orphanPrograms = 0;
    let lastProgressTime = Date.now();
    let settled = false;
    let saxErrorCount = 0;
    // Circuit breaker — once SAX has emitted this many errors, the
    // input is clearly past the point where pause/resume can recover.
    // Without this, malformed mid-stream garbage caused parseSinglePass
    // -Streaming to spin forever logging SAX warnings (separate from
    // the parser.resume crash). Verified by
    // scripts/verify_xmltv_sax_recovery.js test 3.
    const MAX_SAX_ERRORS = 1000;
    // Backstop window: after readStream emits 'end', SAX usually
    // emits 'end' within milliseconds. If it hasn't after this
    // delay it's stuck in an error-recovery loop; force-finalize.
    const END_BACKSTOP_MS = 2000;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve({ channelCount: totalChannels, programCount: totalPrograms });
    };

    const parser = sax.createStream(true, {
      trim: true,
      normalize: true,
      lowercase: true
    });

    const readStream = fs.createReadStream(filePath);

    const pauseUpstream = () => {
      if (!pausedForBackpressure) {
        pausedForBackpressure = true;
        readStream.pause();
      }
    };
    const resumeUpstream = () => {
      if (pausedForBackpressure && activeWrites < MAX_ACTIVE_WRITES && !flushingChannels) {
        pausedForBackpressure = false;
        readStream.resume();
      }
    };

    const reportProgress = (force = false) => {
      const now = Date.now();
      if (!force && now - lastProgressTime < PROGRESS_INTERVAL_MS) return;
      lastProgressTime = now;
      const msg = `Parsed ${totalChannels.toLocaleString()} channels, ${totalPrograms.toLocaleString()} programs (streaming)`;
      logger.info(`[XMLTV Parser] ${msg}`);
      if (onProgress) onProgress(msg);
    };

    const flushChannelsOnce = () => {
      if (channelsFlushed || flushingChannels) return flushingChannels || Promise.resolve();
      pauseUpstream();
      const batch = pendingChannels.splice(0);
      flushingChannels = (async () => {
        try {
          if (batch.length > 0) {
            await dbService.saveChannels(batch);
            totalChannels += batch.length;
            for (const c of batch) channelIdSet.add(c.id);
            const msg = `Inserted ${totalChannels.toLocaleString()} channels`;
            logger.info(`[XMLTV Parser] ${msg}`);
            if (onProgress) onProgress(msg);
          }
          channelsFlushed = true;
        } finally {
          flushingChannels = null;
          resumeUpstream();
          maybeFinalize();
        }
      })();
      flushingChannels.catch((err) => finish(err));
      return flushingChannels;
    };

    const flushProgramsBatch = () => {
      if (programBatch.length === 0) return;
      const batch = programBatch;
      programBatch = [];
      activeWrites++;
      if (activeWrites >= MAX_ACTIVE_WRITES) pauseUpstream();
      dbService.savePrograms(batch)
        .then(() => {
          totalPrograms += batch.length;
          reportProgress();
        })
        .catch((err) => finish(err))
        .finally(() => {
          activeWrites--;
          resumeUpstream();
          maybeFinalize();
        });
    };

    const maybeFinalize = () => {
      if (!endedSignal) return;
      if (flushingChannels) return;
      if (activeWrites > 0) return;
      if (programBatch.length > 0) {
        flushProgramsBatch();
        return;
      }
      if (!channelsFlushed && pendingChannels.length > 0) {
        // File with only channels, no programmes — flush channels now.
        flushChannelsOnce();
        return;
      }
      reportProgress(true);
      logger.info(`[XMLTV Parser] Streaming parse complete: ${totalChannels} channels, ${totalPrograms} programs (skipped ${skippedPrograms}, orphans ${orphanPrograms})`);
      finish(null);
    };

    parser.on('opentag', (node) => {
      currentElement = node.name;

      if (node.name === 'channel') {
        currentChannel = {
          id: node.attributes.id || '',
          sourceId,
          name: '',
          icon: '',
          languageCode: null,
          categoriesCSV: null
        };
      } else if (currentChannel && node.name === 'icon' && node.attributes.src) {
        currentChannel.icon = node.attributes.src;
      } else if (node.name === 'programme') {
        if (!channelsFlushed) {
          // First programme seen — channels section is over. Flush channels now.
          flushChannelsOnce();
        }
        currentProgram = {
          id: '',
          channelId: node.attributes.channel || '',
          sourceId,
          title: '',
          description: null,
          start: parseXMLTVTimestamp(node.attributes.start),
          stop: parseXMLTVTimestamp(node.attributes.stop),
          categories: []
        };
      }
    });

    parser.on('text', (text) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (currentChannel && currentElement === 'display-name') {
        if (!currentChannel.name) currentChannel.name = trimmed;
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

    parser.on('closetag', (tagName) => {
      if (tagName === 'channel' && currentChannel) {
        if (currentChannel.id && currentChannel.name) {
          pendingChannels.push(currentChannel);
          // Register the id for orphan checks HERE, at parse time — not in
          // flushChannelsOnce after the DB insert resolves.
          //
          // flushChannelsOnce is async and only populated channelIdSet once
          // `await dbService.saveChannels(batch)` came back. pauseUpstream()
          // pauses the read stream but cannot un-emit the chunk SAX is already
          // walking, so every programme in that in-flight chunk hit the
          // `!channelIdSet.has(...)` branch and was silently counted as an
          // orphan and dropped. On open-epg sports1 that lost 385 of 1260
          // programmes (30%) even though the file declares all 35 channels
          // before the first programme and has zero real orphans.
          channelIdSet.add(currentChannel.id);
        }
        currentChannel = null;
      } else if (tagName === 'programme' && currentProgram) {
        if (!currentProgram.title || !currentProgram.title.trim()) {
          skippedPrograms++;
        } else if (!currentProgram.start || !currentProgram.stop) {
          skippedPrograms++;
        } else if (!channelIdSet.has(currentProgram.channelId)) {
          orphanPrograms++;
        } else {
          currentProgram.id = `${currentProgram.channelId}_${currentProgram.start.getTime()}_${currentProgram.stop.getTime()}`;
          programBatch.push(currentProgram);
          if (programBatch.length >= PROGRAM_BATCH_SIZE) {
            flushProgramsBatch();
          }
        }
        currentProgram = null;
      }
      currentElement = '';
    });

    parser.on('error', (error) => {
      saxErrorCount += 1;
      if (saxErrorCount > MAX_SAX_ERRORS) {
        // Stop trying to recover. Earlier errors have been logged at
        // warn level; this one stops the parse entirely so the
        // bundled-EPG row gets a proper 'failed' status instead of
        // hanging the worker indefinitely.
        if (!settled) {
          finish(new Error(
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

    parser.on('end', () => {
      endedSignal = true;
      maybeFinalize();
    });

    readStream.on('error', (err) => finish(err));

    // Idle watchdog. The readStream-end backstop we tried first
    // doesn't fire when SAX is stuck — pipe() gates readStream's
    // 'end' on the parser draining, and a parser thrashing in error
    // recovery never drains. So instead we watch for parser-event
    // silence: if the parser hasn't fired any tag/text/error event
    // for IDLE_THRESHOLD_MS AND we're not waiting on a DB flush,
    // assume it's stuck and force-finalize.
    //
    // Cleared automatically when the parse settles (the poll sees
    // settled=true and calls clearInterval).
    const IDLE_THRESHOLD_MS = 3000;
    const POLL_MS = 1000;
    let lastParserActivity = Date.now();
    const recordActivity = () => { lastParserActivity = Date.now(); };
    parser.on('opentag', recordActivity);
    parser.on('text', recordActivity);
    parser.on('closetag', recordActivity);
    parser.on('error', recordActivity);

    const idleWatchdog = setInterval(() => {
      if (settled) {
        clearInterval(idleWatchdog);
        return;
      }
      // Active I/O = legitimately quiet (waiting on a flush). Skip.
      if (activeWrites > 0 || flushingChannels) return;
      // Backpressure = upstream paused on purpose. Skip.
      if (pausedForBackpressure) return;
      const idleFor = Date.now() - lastParserActivity;
      if (idleFor < IDLE_THRESHOLD_MS) return;

      // Truly idle. If we have NO data at all yet, the parse might
      // just be slow to start (cold disk read on a big file). Be
      // patient for the first 10s.
      if (totalChannels === 0 && totalPrograms === 0 && saxErrorCount === 0 && idleFor < 10_000) return;

      clearInterval(idleWatchdog);
      logger.warn(
        `[XMLTV Parser] Idle watchdog fired after ${idleFor}ms ` +
        `(${saxErrorCount} SAX errors, ${totalChannels} channels, ${totalPrograms} programs); force-finalizing`
      );
      if (!endedSignal) {
        endedSignal = true;
        maybeFinalize();
      }
    }, POLL_MS);
    // END_BACKSTOP_MS is no longer used directly but kept as a
    // semantic constant in case future code wants to set a shorter
    // forced-finalize delay.
    void END_BACKSTOP_MS;

    readStream.pipe(parser);
  });
}

module.exports = {
  parseSinglePassStreaming
};
