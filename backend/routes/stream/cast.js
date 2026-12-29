// HLS transcoding for Chromecast: converts MPEG-TS streams to HLS that Chromecast can play
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const logger = require('../../config/logger');
const { httpAgent, httpsAgent } = require('./agents');
const { getCastSession, addCastSession, castSessionsFull, cleanupHLSSession, MAX_HLS_SESSIONS, CAST_ROOT } = require('./castSessions');

/**
 * GET /:sessionId/:channelId/hls.m3u8
 * Serve HLS playlist for Chromecast
 */
async function serveCastPlaylist(req, res) {
  try {
    const { sessionId, channelId } = req.params;
    const sourceId = req.query.source_id; // Get source_id if provided
    const sessionKey = `${sessionId}_${channelId}`;

    logger.info(`HLS playlist request for ${sessionKey}${sourceId ? ` from source ${sourceId}` : ''}`);

    // Get or create HLS session
    let hlsSession = getCastSession(sessionKey);

    if (!hlsSession) {
      // Check if we've hit the max session limit
      if (castSessionsFull()) {
        logger.warn(`Max HLS sessions (${MAX_HLS_SESSIONS}) reached, rejecting new session`);
        return res.status(503).json({ error: 'Too many active HLS sessions, please try again later' });
      }

      logger.info(`Creating new HLS transcoding session for ${sessionKey}`);

      // Create temporary directory for HLS segments
      const hlsDir = path.join(CAST_ROOT, sessionKey);
      if (!fs.existsSync(hlsDir)) {
        fs.mkdirSync(hlsDir, { recursive: true });
      }

      // Ask our own stream endpoint for the stream URL
      const baseUrl = `http://localhost:${process.env.PORT || 5001}`;
      let streamInfoUrl = `${baseUrl}/api/stream/${sessionId}/${channelId}?redirect=true`;
      // Pass through sourceId if provided to ensure correct channel lookup
      if (sourceId) {
        streamInfoUrl += `&source_id=${sourceId}`;
      }

      logger.info(`Fetching stream URL from: ${streamInfoUrl}`);

      const streamInfoResp = await fetch(streamInfoUrl, {
        redirect: 'manual',
        headers: req.headers,
        agent: streamInfoUrl.startsWith('https') ? httpsAgent : httpAgent
      });

      const streamUrl = streamInfoResp.headers.get('location') || streamInfoResp.url;
      logger.info(`Got stream URL for HLS transcoding: ${streamUrl}`);

      // Start ffmpeg transcoding to HLS
      const playlistPath = path.join(hlsDir, 'playlist.m3u8');
      const segmentPattern = path.join(hlsDir, 'segment%03d.ts');

      const ffmpegArgs = [
        '-i', streamUrl,
        '-c:v', 'copy',           // Copy video codec (no re-encoding for speed)
        '-c:a', 'aac',             // Convert audio to AAC for compatibility
        '-b:a', '128k',
        '-f', 'hls',
        '-hls_time', '4',          // 4 second segments
        '-hls_list_size', '10',     // Keep last 10 segments in playlist
        '-hls_flags', 'delete_segments+append_list',
        '-start_number', '0',
        playlistPath
      ];

      logger.info(`Starting ffmpeg with args: ${ffmpegArgs.join(' ')}`);

      const ffmpegProcess = spawn('ffmpeg', ffmpegArgs);
      if (ffmpegProcess.pid) fs.writeFileSync(path.join(hlsDir, 'pid'), String(ffmpegProcess.pid));

      ffmpegProcess.stderr.on('data', (data) => {
        const output = data.toString();
        // Only log important messages (errors, not warnings about bitstream issues)
        if (output.includes('error') || output.includes('failed') || output.includes('Invalid')) {
          logger.error(`[ffmpeg ${sessionKey}] ${output}`);
        } else if (output.includes('frame=')) {
          // Log progress occasionally (every frame info line)
          logger.debug(`[ffmpeg ${sessionKey}] ${output.trim()}`);
        }
        // Skip logging bitstream warnings and timestamp discontinuities - they're normal for live streams
      });

      ffmpegProcess.stdout.on('data', (data) => {
        logger.debug(`[ffmpeg stdout ${sessionKey}] ${data.toString()}`);
      });

      ffmpegProcess.on('error', (error) => {
        logger.error(`ffmpeg error for ${sessionKey}: ${error.message}`);
        cleanupHLSSession(sessionKey);
      });

      ffmpegProcess.on('exit', (code) => {
        logger.info(`ffmpeg exited for ${sessionKey} with code ${code}`);
        if (code !== 0) {
          logger.error(`ffmpeg failed for ${sessionKey}, cleaning up`);
          cleanupHLSSession(sessionKey);
        }
      });

      hlsSession = {
        ffmpegProcess,
        hlsDir,
        playlistPath,
        lastAccess: Date.now(),
        startTime: Date.now()
      };

      addCastSession(sessionKey, hlsSession);

      // Wait for first segments to be generated (up to 10 seconds)
      let waitTime = 0;
      const maxWait = 10000;
      const checkInterval = 500;

      while (waitTime < maxWait && !fs.existsSync(playlistPath)) {
        await new Promise(resolve => setTimeout(resolve, checkInterval));
        waitTime += checkInterval;
      }

      if (!fs.existsSync(playlistPath)) {
        logger.error(`Playlist not created after ${maxWait}ms for ${sessionKey}`);
        // Check if ffmpeg process is still running
        if (ffmpegProcess.killed) {
          logger.error(`ffmpeg process was killed for ${sessionKey}`);
        }
        // List files in the directory
        if (fs.existsSync(hlsDir)) {
          const files = fs.readdirSync(hlsDir);
          logger.info(`Files in HLS dir: ${files.join(', ')}`);
        }
      } else {
        logger.info(`Playlist created after ${waitTime}ms for ${sessionKey}`);
      }
    }

    // Update last access time
    hlsSession.lastAccess = Date.now();

    // Serve the playlist
    if (fs.existsSync(hlsSession.playlistPath)) {
      logger.info(`Serving playlist for ${sessionKey}`);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.sendFile(hlsSession.playlistPath);
    } else {
      logger.warn(`Playlist not ready yet for ${sessionKey}, files in dir: ${fs.existsSync(hlsSession.hlsDir) ? fs.readdirSync(hlsSession.hlsDir).join(', ') : 'dir does not exist'}`);
      res.status(503).send('Playlist not ready, please retry');
    }

  } catch (error) {
    logger.error(`Error serving HLS playlist: ${error.message}`);
    res.status(500).json({ error: error.message });
  }
}

/**
 * GET /:sessionId/:channelId/segment*.ts
 * Serve HLS segments
 */
function serveCastSegment(req, res) {
  try {
    const { sessionId, channelId, segment } = req.params;
    // Only the names ffmpeg writes. Anything else ("..%2F..%2F.env") could name a file
    // outside this folder, and this route needs no login.
    if (!/^playlist\d+\.ts$|^segment\d+\.ts$/.test(segment)) {
      return res.status(404).send('Segment not found');
    }
    const sessionKey = `${sessionId}_${channelId}`;

    const hlsSession = getCastSession(sessionKey);
    if (!hlsSession) {
      return res.status(404).send('HLS session not found');
    }

    // Update last access time
    hlsSession.lastAccess = Date.now();

    const segmentPath = path.join(hlsSession.hlsDir, segment);

    if (fs.existsSync(segmentPath)) {
      res.setHeader('Content-Type', 'video/mp2t');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.sendFile(segmentPath);
    } else {
      logger.warn(`Segment not found: ${segmentPath}`);
      res.status(404).send('Segment not found');
    }

  } catch (error) {
    logger.error(`Error serving HLS segment: ${error.message}`);
    res.status(500).json({ error: error.message });
  }
}

module.exports = { serveCastPlaylist, serveCastSegment };
