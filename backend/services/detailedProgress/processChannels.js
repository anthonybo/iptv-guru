// processChannels: save a loaded channel list (source row, channels, session).
const { toDbChannel } = require('../../utils/channelRows');
const logger = require('../../config/logger');
const sessionStorage = require('../../utils/session');
const { broadcastSSEUpdate } = require('../../utils/sseUtils');
const iptvDatabaseService = require('../iptvDatabase');
const epgService = require('../epgService');
const { sendProgressUpdate } = require('./helpers');

// Helper function to process channels after they've been loaded
async function processChannels(sessionId, channels, userId = null, options = {}) {
  sendProgressUpdate(sessionId, 'processing_channels', 25, `Processing ${channels.length} channels`);
  
  // Generate categories from actual channels
  // Force garbage collection first if available
  if (global.gc) {
    try {
      global.gc();
      logger.debug('Performed garbage collection before generating categories');
    } catch (err) {
      logger.warn('Failed to perform garbage collection', { error: err.message });
    }
  }

  sendProgressUpdate(sessionId, 'generating_categories', 30, 'Generating channel categories');
  const categories = channels.reduce((acc, ch) => {
    const groupTitle = ch.groupTitle || 'Uncategorized';
    acc[groupTitle] = (acc[groupTitle] || 0) + 1;
    return acc;
  }, {});

  const categoriesArray = Object.entries(categories)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));

  logger.info(`Generated ${categoriesArray.length} categories from ${channels.length} channels`);

  // Store in session
  let session = sessionStorage.getSession(sessionId);
  sessionStorage.updateSession(sessionId, { 
    data: {
      ...(session?.data || {}),
      categories: categoriesArray,
      channels: channels,
      channelsCount: channels.length,
      categoriesCount: categoriesArray.length
    }
  });

  // Send an update to the client that channels are available
  broadcastSSEUpdate({
    type: 'channels_available',
    stage: 'channels_loaded',
    message: `Successfully loaded ${channels.length} channels`,
    channelCount: channels.length,
    progress: 40,
    sessionId,
    totalChannels: channels.length,
    categories: categoriesArray
  }, sessionId);
  
  // Progress steps only. These used to wait 0.5 s each and then build 24 fake
  // programmes per channel into the session (730 ms of main-thread work and
  // ~72 MB for a 10,000-channel account) that nothing ever read.
  sendProgressUpdate(sessionId, 'loading_epg', 55, 'Loading EPG data sources');
  sendProgressUpdate(sessionId, 'processing_epg', 70, 'Processing EPG data');
  sendProgressUpdate(sessionId, 'matching_epg', 85, 'Matching channels with EPG data');
  
  
  // Finalizing (95-100%)
  sendProgressUpdate(sessionId, 'finalizing', 95, 'Optimizing data and finalizing');
  
  // Force garbage collection to free memory
  if (global.gc) {
    try {
      global.gc();
      logger.debug('Performed garbage collection before completion');
    } catch (err) {
      logger.warn('Failed to perform garbage collection', { error: err.message });
    }
  }
  
  // Progress — NOT 'complete' yet. Channel rows haven't been persisted to the DB,
  // so iptv_sources.channel_count is still null. If we broadcast 'complete' here
  // the frontend refreshes the source list while the count is 0. The authoritative
  // `complete` event is the broadcastSSEUpdate({type:'complete'}) below, after
  // saveChannels has run.
  sendProgressUpdate(sessionId, 'persisting', 97, 'Saving channels to database…');

  // Mark session as complete
  try {
    sessionStorage.updateSession(sessionId, {
      status: 'complete',
      completedAt: new Date()
    });
    
    // Get the final session state
    const finalSession = sessionStorage.getSession(sessionId);
    logger.debug(`Final session state for ${sessionId}: status=${finalSession.status}, channels=${finalSession.data?.channels?.length}, categories=${finalSession.data?.categories?.length}`);
  } catch (finalizeError) {
    logger.error(`Error finalizing session: ${finalizeError.message}`);
  }
  
  // Save channels to database for persistence
  let savedSourceId = null;
  try {
    if (channels && channels.length > 0) {
      logger.info(`Saving ${channels.length} channels to database for persistence${userId ? ` (user ${userId})` : ''}`);

      // Get credentials from options parameter FIRST (passed from load request),
      // then fallback to session data if not in options
      const session = sessionStorage.getSession(sessionId);
      logger.debug(`Session data keys: ${Object.keys(session?.data || {}).join(', ')}`);
      logger.debug(`Options keys: ${Object.keys(options || {}).join(', ')}`);

      const sessionData = session?.data || {};
      const xtreamServer = options.xtreamServer || sessionData.xtreamServer || sessionData.options?.xtreamServer;
      const xtreamUsername = options.xtreamUsername || sessionData.xtreamUsername || sessionData.options?.xtreamUsername;
      const xtreamPassword = options.xtreamPassword || sessionData.xtreamPassword || sessionData.options?.xtreamPassword;
      const m3uUrl = options.m3uUrl || sessionData.m3uUrl || sessionData.options?.m3uUrl;
      const portalUrl = options.portalUrl || sessionData.portalUrl || sessionData.options?.portalUrl;
      const macAddress = options.macAddress || sessionData.macAddress || sessionData.options?.macAddress;

      logger.debug(`Source info from options/session: type=${xtreamServer ? 'xtream' : portalUrl ? 'stalker' : m3uUrl ? 'm3u' : 'unknown'}, hasXtreamServer=${!!xtreamServer}, hasPortal=${!!portalUrl}, hasM3u=${!!m3uUrl}, sessionId=${sessionId}`);

      // Create source info
      const sourceInfo = {
        user_id: userId,
        name: xtreamServer || portalUrl || m3uUrl || sessionId,
        url: xtreamServer || portalUrl || m3uUrl || sessionId,
        username: xtreamUsername || '',
        password: xtreamPassword || '',
        mac_address: macAddress || null,
        type: xtreamServer ? 'xtream' : portalUrl ? 'stalker' : m3uUrl ? 'm3u' : 'unknown'
      };

      // Fetch account info from Xtream API if this is an Xtream source
      if (xtreamServer && xtreamUsername && xtreamPassword) {
        logger.debug('Fetching account info from Xtream API');
        try {
          const accountInfo = await epgService.fetchXtreamAccountInfo(
            xtreamServer,
            xtreamUsername,
            xtreamPassword
          );

          // Add account info to sourceInfo
          Object.assign(sourceInfo, accountInfo);
          logger.debug('Account info fetched successfully');
        } catch (accountError) {
          logger.warn(`Could not fetch account info: ${accountError.message}`);
        }
      }

      // Fetch account info from Stalker portal if this is a Stalker source
      if (portalUrl && macAddress && options.stalkerAccountInfo) {
        logger.debug('Using Stalker account info from portal response');
        Object.assign(sourceInfo, options.stalkerAccountInfo);
      }

      // Save source
      const savedSource = await iptvDatabaseService.saveSource(sourceInfo);
      const sourceId = savedSource.id || savedSource; // Handle both object and ID return types
      savedSourceId = sourceId;
      logger.info(`Source saved with ID: ${sourceId}`);

      // Transform and save channels with source metadata
      const dbChannels = channels.map(ch => toDbChannel(ch, sourceInfo));

      // Pass an onProgress callback so the SSE pipe can update the
      // BulkAdd modal's "Saving to database…" row in real time.
      // Without this the row sits at "97% · Still working on saving
      // to database" for 5+ minutes with nothing on the wire — the
      // user had no way to tell working from frozen.
      let persistPct = 97;
      await iptvDatabaseService.saveChannels(sourceId, dbChannels, {
        // Queued behind another account's save, and the search-index and
        // name-index steps after the COPY: minutes with no row count, each
        // repeated every ~10 s with the elapsed time so the UI's stall
        // detector (unchanged message for 60 s) sees it is still moving.
        onStatus: (message) => sendProgressUpdate(sessionId, 'persisting', persistPct, message),
        onProgress: ({ saved, total }) => {
          // The progress band 97→99% is reserved for the INSERT loop.
          // We map saved/total into that 2-point window so the
          // existing 'persisting' step retains its position in the
          // overall pipeline visual. The text gives the user the
          // concrete numbers ("4,200 / 8,238 channels saved (51%)").
          const innerPct = total > 0 ? Math.floor((saved / total) * 100) : 0;
          const outerPct = 97 + Math.floor((innerPct / 100) * 2); // 97..99
          persistPct = outerPct;
          sendProgressUpdate(
            sessionId,
            'persisting',
            outerPct,
            `Saving channels to database… ${saved.toLocaleString()} / ${total.toLocaleString()} (${innerPct}%)`
          );
        }
      });
      logger.info(`Successfully saved ${dbChannels.length} channels to database`);

      // Associate session with source
      await iptvDatabaseService.associateSourceWithSession(sessionId, sourceId);
      logger.debug(`Associated session ${sessionId} with source ${sourceId}`);

      // If user is authenticated, create user preference for this source
      if (userId) {
        try {
          await iptvDatabaseService.createUserIPTVPreference(userId, sourceId, {
            nickname: sourceInfo.name,
            isActive: true
          });
          logger.debug(`Created user preference for user ${userId}, source ${sourceId}`);
        } catch (prefError) {
          // Don't fail the whole operation if preference creation fails
          logger.warn(`Failed to create user preference: ${prefError.message}`);
        }
      }

    }
  } catch (dbError) {
    logger.error(`Error saving to database: ${dbError.message}`, { stack: dbError.stack });
    // Not 'complete': the channels never reached the database. Reporting it
    // complete is how account 733 was shown Done with nothing in it (2026-10-27).
    const message = `Saving channels failed: ${dbError.message}`;
    if (savedSourceId) {
      try {
        await iptvDatabaseService.markSourceSaveFailed(savedSourceId, message);
      } catch (markError) {
        logger.warn(`Could not record the failed save on source ${savedSourceId}: ${markError.message}`);
      }
    }
    broadcastSSEUpdate({ type: 'error', message, timestamp: new Date().toISOString(), sessionId }, sessionId);
    return;
  }

  // Send completion event with more detailed info (no stream diagnostics)
  broadcastSSEUpdate({
    type: 'complete',
    message: 'Data processing completed successfully',
    timestamp: new Date().toISOString(),
    channelCount: channels.length,
    sessionId
  }, sessionId);

  logger.info(`Completed detailed processing for session ${sessionId}`);
}

module.exports = { processChannels };
