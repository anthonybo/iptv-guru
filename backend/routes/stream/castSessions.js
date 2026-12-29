// Running HLS transcodes for Chromecast. The one map of them lives here.
const fs = require('fs');
const os = require('os');
const path = require('path');
const logger = require('../../config/logger');
const { killOrphan } = require('../../utils/orphanFfmpeg');

const CAST_ROOT = path.join(os.tmpdir(), 'hls');

// Store active HLS transcoding sessions
const hlsSessions = new Map();
const MAX_HLS_SESSIONS = 10; // Maximum concurrent HLS sessions to prevent resource exhaustion

// Clean up HLS session
function cleanupHLSSession(sessionKey) {
  const session = hlsSessions.get(sessionKey);
  if (session) {
    logger.info(`Cleaning up HLS session: ${sessionKey}`);

    // Kill ffmpeg process
    if (session.ffmpegProcess && !session.ffmpegProcess.killed) {
      session.ffmpegProcess.kill('SIGKILL');
    }

    // Clean up temporary files
    if (session.hlsDir && fs.existsSync(session.hlsDir)) {
      try {
        const files = fs.readdirSync(session.hlsDir);
        files.forEach(file => {
          fs.unlinkSync(path.join(session.hlsDir, file));
        });
        fs.rmdirSync(session.hlsDir);
        logger.info(`Cleaned up HLS directory: ${session.hlsDir}`);
      } catch (err) {
        logger.error(`Error cleaning up HLS directory: ${err.message}`);
      }
    }

    hlsSessions.delete(sessionKey);
  }
}

// Nobody else ends these when the server stops: they would go on reading from the provider.
process.on('exit', () => {
  for (const { ffmpegProcess } of hlsSessions.values()) {
    try { ffmpegProcess.kill('SIGKILL'); } catch (_) { /* gone */ }
  }
});
// After a crash: stop what it left running.
if (fs.existsSync(CAST_ROOT)) fs.readdirSync(CAST_ROOT).forEach((name) => killOrphan(path.join(CAST_ROOT, name)));

// Cleanup old HLS sessions periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, session] of hlsSessions.entries()) {
    // Clean up sessions older than 5 minutes with no activity
    if (now - session.lastAccess > 5 * 60 * 1000) {
      logger.info(`Cleaning up inactive HLS session: ${key}`);
      cleanupHLSSession(key);
    }
  }
}, 60 * 1000); // Check every minute

const getCastSession = (sessionKey) => hlsSessions.get(sessionKey);
const addCastSession = (sessionKey, session) => { hlsSessions.set(sessionKey, session); };
const castSessionsFull = () => hlsSessions.size >= MAX_HLS_SESSIONS;

module.exports = { getCastSession, addCastSession, castSessionsFull, cleanupHLSSession, MAX_HLS_SESSIONS, CAST_ROOT };
