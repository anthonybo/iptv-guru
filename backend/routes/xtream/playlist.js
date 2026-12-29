const fs = require('fs');
const logger = require('../../config/logger');
const { validateCredentials } = require('./credentials');

/**
 * GET /api/xtream/get.php
 * Xtream-compatible endpoint for M3U playlist
 */
async function playlist(req, res) {
  const { username, password, type = 'm3u_plus', output = 'ts' } = req.query;

  if (!username || !password) {
    logger.error('Missing credentials for XTREAM M3U');
    return res.status(400).send('Missing username or password');
  }

  const credential = await validateCredentials(username, password);

  if (!credential) {
    logger.error('Invalid credentials for XTREAM M3U', { username });
    return res.status(403).send('Invalid credentials');
  }

  logger.debug('Serving XTREAM M3U', { username, type, output, channelCount: credential.channel_count });

  // Read M3U file from disk
  try {
    if (!credential.m3u_file || !fs.existsSync(credential.m3u_file)) {
      logger.error('M3U file not found', { file: credential.m3u_file });
      return res.status(404).send('M3U file not found');
    }

    const m3uContent = fs.readFileSync(credential.m3u_file, 'utf8');

    res.set('Content-Type', 'application/x-mpegurl');
    res.set('Content-Disposition', `attachment; filename="playlist_${username}.m3u"`);
    res.send(m3uContent);
  } catch (error) {
    logger.error('Error reading M3U file:', error);
    res.status(500).send('Error reading M3U file');
  }
}

module.exports = playlist;
