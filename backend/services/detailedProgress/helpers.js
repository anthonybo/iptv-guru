// Progress helpers for detailedProgressService: SSE progress updates, the
// fetch/parse steps that report progress, and small utilities.
const logger = require('../../config/logger');
const { broadcastSSEUpdate } = require('../../utils/sseUtils');
const { fetchURL } = require('../../utils/fetchUtils');


/**
 * Helper to create a delay
 * @param {number} ms - Milliseconds to delay
 * @returns {Promise<void>}
 */
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Send a progress update via SSE
 * @param {string} sessionId - Session ID
 * @param {string} stage - Current processing stage
 * @param {number} progress - Progress percentage (0-100)
 * @param {string} message - Status message
 */
const sendProgressUpdate = (sessionId, stage, progress, message) => {
  if (!sessionId) return;

  logger.debug(`Progress update [${sessionId}]: ${stage} - ${progress}% - ${message}`);

  try {
    // Determine event type based on stage
    const eventType = stage === 'error' || stage === 'fetch_error' || stage === 'channel_error' || stage === 'cache_error'
      ? 'error'
      : stage === 'complete'
        ? 'complete'
        : 'progress';

    // Make sure we have app available from the global context
    const app = global.app;

    // First try the direct app.locals approach if available
    if (app && app.locals && app.locals.sessions && app.locals.sessions[sessionId]) {
      const session = app.locals.sessions[sessionId];
      if (session.clients && session.clients.length > 0) {
        session.clients.forEach(client => {
          if (!client.res.writableEnded) {
            const data = JSON.stringify({
              type: eventType,
              stage,
              message,
              percentage: progress,
              timestamp: new Date().toISOString(),
              sessionId
            });
            // Send with named event type for error and complete events
            if (eventType !== 'progress') {
              client.res.write(`event: ${eventType}\n`);
            }
            client.res.write(`data: ${data}\n\n`);
          }
        });
        logger.debug(`Direct SSE update (${eventType}) sent to ${session.clients.length} clients`);
        return;
      }
    }

    // Fall back to the broadcastSSEUpdate function
    broadcastSSEUpdate({
      type: eventType,
      stage,
      message,
      percentage: progress,
      timestamp: new Date().toISOString(),
      sessionId
    }, sessionId);
  } catch (error) {
    logger.error(`Error sending progress update: ${error.message}`, error);
  }
};

/**
 * Generate test channels for development
 * @param {number} count - Number of channels to generate
 * @returns {Array} Array of test channels
 */
const generateTestChannels = (count) => {
  const categories = ['Movies', 'Sports', 'News', 'Entertainment', 'Kids'];
  const langs = ['en', 'fr', 'es', 'de', 'it'];
  
  return Array.from({ length: count }, (_, i) => {
    const num = i + 1;
    const groupTitle = categories[i % categories.length];
    return {
      tvgId: `test_channel_${num}`,
      name: `Test Channel ${num}`,
      groupTitle: groupTitle,
      language: langs[i % langs.length],
      url: `http://example.com/stream/${num}.ts`
    };
  });
};


/**
 * Fetch a URL with progress updates
 * @param {string} url - URL to fetch
 * @param {string} sessionId - Session ID for progress updates
 * @returns {Promise<Buffer>} - Response data
 */
async function fetchWithProgressUpdates(url, sessionId) {
  // Get the start time
  const startTime = Date.now();
  
  // Send initial progress
  sendProgressUpdate(sessionId, 'fetch_starting', 18, 'Starting download from provider');
  
  try {
    // Create fetch options
    const fetchOptions = {
      timeout: 60000, // 60 second timeout
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      }
    };
    
    // Start the fetch
    const response = await fetchURL(url, fetchOptions);
    
    // Get the response buffer
    const buffer = await response.arrayBuffer();
    const data = Buffer.from(buffer);
    
    // Check for valid M3U content
    const contentStr = data.toString('utf8').substring(0, 1000);
    if (!contentStr.includes('#EXTM3U')) {
      logger.error(`Invalid M3U content received from ${url}. First 200 chars: ${contentStr.substring(0, 200)}`);
      sendProgressUpdate(sessionId, 'fetch_error', 19, 'Invalid M3U content received from provider');
      throw new Error('Invalid M3U content received from provider');
    }
    
    // Calculate download speed and time
    const endTime = Date.now();
    const duration = (endTime - startTime) / 1000; // in seconds
    const sizeInMB = data.length / (1024 * 1024);
    const speedMBps = sizeInMB / duration;
    
    // Log download statistics
    logger.info(`Download complete: ${Math.round(sizeInMB * 10) / 10} MB in ${Math.round(duration * 10) / 10}s (${Math.round(speedMBps * 100) / 100} MB/s)`);
    
    // Send completion update
    sendProgressUpdate(sessionId, 'fetch_complete', 20, `Download complete: ${Math.round(sizeInMB * 10) / 10} MB`);
    
    return data;
  } catch (error) {
    logger.error(`Error fetching URL: ${error.message}`);
    sendProgressUpdate(sessionId, 'fetch_error', 19, `Error downloading: ${error.message.substring(0, 100)}`);
    throw error;
  }
}

/**
 * Parse M3U content with progress updates
 * @param {string} m3uContent - M3U content to parse
 * @param {string} sessionId - Session ID for progress updates
 * @returns {Promise<Array>} - Array of parsed channels
 */
async function parseM3UWithProgressUpdates(m3uContent, sessionId) {
  return new Promise((resolve) => {
    sendProgressUpdate(sessionId, 'parse_starting', 21, 'Starting M3U parsing');
    
    const lines = m3uContent.split('\n').map(line => line.trim());
    const totalLines = lines.length;
    const channels = [];
    let channelCount = 0;
    let currentChannel = null;
    let processedLines = 0;
    let lastProgressUpdate = Date.now();
    
    // Process in batches to avoid blocking the event loop
    function processNextBatch(startIndex, batchSize = 5000) {
      const endIndex = Math.min(startIndex + batchSize, totalLines);
      
      for (let i = startIndex; i < endIndex; i++) {
        const line = lines[i];
        processedLines++;
        
        // Send progress update at intervals
        const now = Date.now();
        if (processedLines % 50000 === 0 || now - lastProgressUpdate > 1000) {
          const percentComplete = Math.min(Math.floor((processedLines / totalLines) * 100), 100);
          const progress = 21 + Math.floor(percentComplete / 100);
          sendProgressUpdate(sessionId, 'parsing_m3u', progress, 
            `Parsing channels: ${processedLines} of ${totalLines} lines (${channelCount} channels found)`);
          lastProgressUpdate = now;
        }
        
        // Skip empty lines or the M3U header
        if (!line || line.startsWith('#EXTM3U')) continue;
        
        // Parse #EXTINF lines
        if (line.startsWith('#EXTINF')) {
          channelCount++;
          const extInfMatch = line.match(/^#EXTINF:-?\d+\s*(.*?),(.+)/);
          if (!extInfMatch) {
            continue;
          }
          
          const attributesStr = extInfMatch[1];
          const name = extInfMatch[2].trim();
          
          // Parse attributes
          const attributes = {};
          const attrMatches = attributesStr.matchAll(/(\w+-\w+|\w+)="([^"]*)"/g);
          for (const match of attrMatches) {
            attributes[match[1]] = match[2];
          }
          
          const tvgId = attributes['tvg-id'] || `channel_${generateChannelId(name, channelCount)}`;
          const groupTitle = attributes['group-title'] || 'Uncategorized';
          const tvgName = attributes['tvg-name'] || name;
          
          currentChannel = { tvgId, name: tvgName, groupTitle };
        }
        // Parse the URL (the line after #EXTINF)
        else if (currentChannel && line && !line.startsWith('#')) {
          currentChannel.url = line;
          channels.push(currentChannel);
          currentChannel = null;
        }
      }
      
      // Continue with next batch or resolve
      if (endIndex < totalLines) {
        // Allow other operations to happen between batches
        setTimeout(() => processNextBatch(endIndex), 0);
      } else {
        // Deduplication by tvgId
        const uniqueChannels = Array.from(new Map(channels.map(ch => [ch.tvgId, ch])).values());
        logger.info(`Filtered ${channelCount} M3U entries to ${uniqueChannels.length} unique channels`);
        
        sendProgressUpdate(sessionId, 'parsing_complete', 24, 
          `Parsing complete: ${uniqueChannels.length} unique channels found`);
        
        resolve(uniqueChannels);
      }
    }
    
    // Start processing
    processNextBatch(0);
  });
}

/**
 * Generate a unique channel ID
 * @param {string} name - Channel name
 * @param {number} count - Channel count
 * @returns {string} - Unique ID
 */
function generateChannelId(name, count) {
  const nameHash = name.split('').reduce((hash, char) => {
    return ((hash << 5) - hash) + char.charCodeAt(0);
  }, 0);

  return Math.abs(nameHash + count).toString(36);
}

module.exports = {
  delay,
  sendProgressUpdate,
  generateTestChannels,
  fetchWithProgressUpdates,
  parseM3UWithProgressUpdates,
  generateChannelId,
};
