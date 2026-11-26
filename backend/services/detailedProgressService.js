/**
 * Detailed Progress Service
 * Manages detailed step-by-step progress updates with session management
 */
const { toDbChannel } = require('../utils/channelRows');
const logger = require('../config/logger');
const sessionStorage = require('../utils/session');
const { broadcastSSEUpdate } = require('../utils/sseUtils');
const { fetchURL } = require('../utils/fetchUtils');
const m3uService = require('../services/m3uService');
const iptvDatabaseService = require('../services/iptvDatabase');
const epgService = require('../services/epgService');
const path = require('path');
const fs = require('fs');
const { processChannels } = require('./detailedProgress/processChannels');
const {
  delay,
  sendProgressUpdate,
  fetchWithProgressUpdates,
  parseM3UWithProgressUpdates,
} = require('./detailedProgress/helpers');

/**
 * Process a request with detailed progress updates
 * @param {string} sessionId - The session ID
 * @param {Object} options - Processing options
 * @returns {Promise<void>}
 */
const processWithDetailedUpdates = async (sessionId, options) => {
  if (!sessionId) {
    logger.error('Invalid sessionId provided to processWithDetailedUpdates');
    return;
  }
  
  const { m3uUrl, epgUrl, xtreamUsername, xtreamPassword, xtreamServer, portalUrl, macAddress, forceUpdate, uploadedFiles, userId } = options;
  
  // Get or create session
  let session = sessionStorage.getSession(sessionId);
  if (!session) {
    logger.info(`Creating new session for ID ${sessionId}`);
    session = sessionStorage.createSession(sessionId, {
      status: 'processing',
      data: {
        channels: [],
        epg: {},
        options
      }
    });
    
    // Double-check session was created successfully
    if (!session) {
      logger.error(`Failed to create session for ${sessionId}`);
      return;
    }
  }
  
  // Send immediate progress update to confirm processing has started
  broadcastSSEUpdate({
    type: 'progress',
    stage: 'starting',
    message: 'Starting data processing',
    progress: 1,
    sessionId
  }, sessionId);
  
  // Delay a short while to ensure the client receives the initial update
  await delay(300);
  
  // Cache check stage (5%)
  sendProgressUpdate(sessionId, 'checking_cache', 5, 'Checking for cached data');
  
  // Determine cache key and files
  const cacheKey = xtreamUsername && xtreamPassword && xtreamServer
    ? `${xtreamServer}:${xtreamUsername}:${xtreamPassword}`.replace(/[\/\\:]/g, '_')
    : portalUrl && macAddress
      ? `${portalUrl}:${macAddress}`.replace(/[\/\\:]/g, '_')
      : `default_${sessionId}`;
    
  const cacheDir = path.join(process.cwd(), 'cache');
  const cacheChannelsFile = path.join(cacheDir, `${cacheKey}_channels.json`);
  const cacheValid = !forceUpdate && fs.existsSync(cacheChannelsFile) && 
    (Date.now() - fs.statSync(cacheChannelsFile).mtime.getTime() < 24 * 60 * 60 * 1000);
  
  let channels = [];
  
  if (cacheValid) {
    try {
      sendProgressUpdate(sessionId, 'loading_cache', 10, 'Loading channels from cache');
      logger.info(`Loading channels from cache file: ${cacheChannelsFile}`);
      
      const cacheData = fs.readFileSync(cacheChannelsFile, 'utf8');
      channels = JSON.parse(cacheData);
      
      if (channels && channels.length > 0) {
        logger.info(`Successfully loaded ${channels.length} channels from cache`);
        sendProgressUpdate(sessionId, 'cache_loaded', 15, `Loaded ${channels.length} channels from cache`);

        // Process the cached channels
        processChannels(sessionId, channels, userId, options);
        return;
      } else {
        logger.warn('Cache file exists but contains no valid channels, will load fresh data');
      }
    } catch (cacheError) {
      logger.error(`Error loading from cache: ${cacheError.message}`);
      sendProgressUpdate(sessionId, 'cache_error', 12, 'Error loading from cache, will fetch fresh data');
    }
  }
  
  // Channel loading stages (15-25%)
  sendProgressUpdate(sessionId, 'loading_channels', 15, 'Loading channel data');
  
  // Actually load the real channels from Xtream
  try {
    if (xtreamUsername && xtreamPassword && xtreamServer) {
      logger.info(`Loading real channels from Xtream server: ${xtreamServer}`);

      // Prepare the Xtream URL
      const baseUrl = xtreamServer.endsWith('/') ? xtreamServer : `${xtreamServer}/`;

      // Try JSON API first (player_api.php) - more reliable, less likely to be blocked by Cloudflare
      let useJsonApi = false;
      const jsonApiUrl = `${baseUrl}player_api.php?username=${xtreamUsername}&password=${xtreamPassword}&action=get_live_streams`;

      sendProgressUpdate(sessionId, 'fetching_channels', 18, 'Fetching channel data from provider');

      try {
        logger.debug(`Trying Xtream JSON API for server: ${xtreamServer}`);
        const fetch = require('node-fetch');
        const jsonResponse = await fetch(jsonApiUrl, {
          timeout: 60000,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'application/json, */*'
          }
        });

        if (jsonResponse.ok) {
          const jsonData = await jsonResponse.json();
          if (Array.isArray(jsonData) && jsonData.length > 0) {
            useJsonApi = true;
            logger.info(`Successfully fetched ${jsonData.length} channels from Xtream JSON API`);

            // Convert JSON API format to our channel format
            // IMPORTANT: Each channel must have a unique 'id' field using xtream_{stream_id}
            // This prevents duplicate channel IDs when the same channel name appears multiple times
            sendProgressUpdate(sessionId, 'parsing_channels', 22, 'Processing channel data');
            channels = jsonData.map(ch => ({
              id: `xtream_${ch.stream_id}`,  // Unique ID based on stream_id
              name: ch.name,
              url: `${baseUrl}live/${xtreamUsername}/${xtreamPassword}/${ch.stream_id}.ts`,
              logo: ch.stream_icon || '',
              groupTitle: ch.category_id ? `Category ${ch.category_id}` : 'Uncategorized',
              epgChannelId: ch.epg_channel_id || '',
              tvgId: ch.epg_channel_id || '',
              tvgName: ch.name,
              streamId: ch.stream_id,
              categoryId: ch.category_id
            }));

            // Try to get categories for proper group names
            try {
              const catUrl = `${baseUrl}player_api.php?username=${xtreamUsername}&password=${xtreamPassword}&action=get_live_categories`;
              const catResponse = await fetch(catUrl, {
                timeout: 30000,
                headers: {
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
                }
              });
              if (catResponse.ok) {
                const categories = await catResponse.json();
                if (Array.isArray(categories)) {
                  const catMap = {};
                  categories.forEach(cat => {
                    catMap[cat.category_id] = cat.category_name;
                  });
                  // Update channel group titles with actual category names
                  channels.forEach(ch => {
                    if (ch.categoryId && catMap[ch.categoryId]) {
                      ch.groupTitle = catMap[ch.categoryId];
                    }
                  });
                  logger.info(`Applied ${categories.length} category names to channels`);
                }
              }
            } catch (catError) {
              logger.warn(`Could not fetch categories: ${catError.message}`);
            }
          }
        }
      } catch (jsonError) {
        logger.warn(`JSON API failed, falling back to M3U: ${jsonError.message}`);
      }

      // Fall back to M3U endpoint if JSON API didn't work
      if (!useJsonApi) {
        const xtreamM3uUrl = `${baseUrl}get.php?username=${xtreamUsername}&password=${xtreamPassword}&type=m3u_plus&output=ts`;
        logger.info(`Falling back to M3U endpoint for server: ${xtreamServer}`);

        sendProgressUpdate(sessionId, 'fetching_m3u', 18, 'Fetching M3U data from provider');
        const buffer = await fetchWithProgressUpdates(xtreamM3uUrl, sessionId);
        const m3uContent = buffer.toString('utf8');

        if (!m3uContent || !m3uContent.includes('#EXTM3U')) {
          throw new Error('Invalid M3U content received from Xtream provider');
        }

        logger.info(`Successfully fetched M3U content: ${Math.round(m3uContent.length / 1024 / 1024 * 10) / 10} MB`);

        // Parse the M3U content with progress updates
        sendProgressUpdate(sessionId, 'parsing_m3u', 22, 'Parsing channel data');
        channels = await parseM3UWithProgressUpdates(m3uContent, sessionId);
      }

      if (!channels || channels.length === 0) {
        throw new Error('No channels found from Xtream provider');
      }

      logger.info(`Successfully loaded ${channels.length} channels from Xtream`);
      
      // Save to cache
      try {
        if (!fs.existsSync(cacheDir)) {
          fs.mkdirSync(cacheDir, { recursive: true });
        }
        
        fs.writeFileSync(cacheChannelsFile, JSON.stringify(channels, null, 2));
        logger.info(`Saved ${channels.length} channels to cache: ${cacheChannelsFile}`);
      } catch (cacheError) {
        logger.error(`Error saving to cache: ${cacheError.message}`);
      }

      // Process the channels
      processChannels(sessionId, channels, userId, options);
    } else if (portalUrl && macAddress) {
      // Load channels from Stalker/MAG portal
      logger.info(`Loading channels from Stalker portal: ${portalUrl}`);

      const stalkerService = require('./stalkerService');

      sendProgressUpdate(sessionId, 'loading_stalker', 18, 'Connecting to Stalker portal');

      // Create progress callback for Stalker pagination
      const onProgress = (progressInfo) => {
        const { channelsLoaded, totalChannels, page, message } = progressInfo;
        // Map progress from 18% to 24% based on channel loading progress
        const baseProgress = 18;
        const progressRange = 6; // 18% to 24%
        const loadProgress = Math.floor((channelsLoaded / totalChannels) * progressRange);
        const currentProgress = Math.min(baseProgress + loadProgress, 24);

        sendProgressUpdate(
          sessionId,
          'loading_stalker_channels',
          currentProgress,
          `${message} - ${Math.floor((channelsLoaded / totalChannels) * 100)}%`
        );
      };

      const stalkerResult = await stalkerService.loadStalkerEPG(portalUrl, macAddress, { onProgress });

      if (!stalkerResult.success) {
        throw new Error(stalkerResult.error || 'Failed to load from Stalker portal');
      }

      channels = stalkerResult.channels;

      if (!channels || channels.length === 0) {
        throw new Error('No channels found from Stalker portal');
      }

      logger.info(`Successfully loaded ${channels.length} channels from Stalker portal`);

      // Save to cache
      try {
        if (!fs.existsSync(cacheDir)) {
          fs.mkdirSync(cacheDir, { recursive: true });
        }

        fs.writeFileSync(cacheChannelsFile, JSON.stringify(channels, null, 2));
        logger.info(`Saved ${channels.length} channels to cache: ${cacheChannelsFile}`);
      } catch (cacheError) {
        logger.error(`Error saving to cache: ${cacheError.message}`);
      }

      // Process the channels with Stalker account info
      processChannels(sessionId, channels, userId, { ...options, stalkerAccountInfo: stalkerResult.accountInfo, stalkerCategories: stalkerResult.categories });
    } else {
      logger.error('No IPTV credentials provided');
      broadcastSSEUpdate({
        type: 'error',
        message: 'No IPTV credentials provided',
        stage: 'channel_error',
        sessionId
      }, sessionId);
      return;
    }
  } catch (error) {
    logger.error(`Error loading channels: ${error.message}`);

    // Provide clear error feedback to the user
    broadcastSSEUpdate({
      type: 'error',
      message: `Error loading channels: ${error.message}`,
      stage: 'channel_error',
      sessionId
    }, sessionId);
    return;
  }
};

module.exports = {
  processWithDetailedUpdates,
  _test: { processChannels }
};