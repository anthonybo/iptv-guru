const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const { getServerIpAddress } = require('./serverAddress');

/**
 * GET /api/generate
 * Get all generated XTREAM credentials for the authenticated user
 */
async function listCredentials(req, res) {
  try {
    const userId = req.user?.id;

    if (!userId) {
      logger.error('Get credentials: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Get all credentials for this user from PostgreSQL
    const result = await postgresService.query(`
      SELECT
        id,
        username,
        password,
        created_at,
        last_used as last_accessed
      FROM credentials
      WHERE user_id = $1
      ORDER BY created_at DESC
    `, [userId]);

    const credentials = result.rows || [];

    // Add URLs to each credential
    const serverIp = getServerIpAddress();
    const port = process.env.PORT || 5001;
    const baseUrl = process.env.BASE_URL || `http://${serverIp}:${port}`;

    const credentialsWithUrls = credentials.map(cred => ({
      ...cred,
      credential_id: cred.username,  // For backwards compatibility with frontend
      xtreamUrl: `${baseUrl}/api/xtream`,
      xtreamEpgUrl: `${baseUrl}/api/xtream/xmltv.php?username=${cred.username}&password=${cred.password}`,
      m3uUrl: `${baseUrl}/api/xtream/get.php?username=${cred.username}&password=${cred.password}&type=m3u_plus&output=ts`
    }));

    res.json({
      credentials: credentialsWithUrls,
      count: credentialsWithUrls.length
    });
  } catch (error) {
    logger.error('Get credentials failed', { error: error.message, stack: error.stack });
    res.status(500).json({ error: error.message });
  }
}

/**
 * DELETE /api/generate/:credentialId
 * Delete a generated credential
 */
async function deleteCredential(req, res) {
  try {
    const userId = req.user?.id;
    const { credentialId } = req.params;

    if (!userId) {
      logger.error('Delete credential: No user ID in request');
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Delete the credential from PostgreSQL (only if it belongs to this user)
    // Note: PostgreSQL credentials table uses 'username' as unique key, not 'credential_id'
    const result = await postgresService.query(`
      DELETE FROM credentials
      WHERE username = $1 AND user_id = $2
    `, [credentialId, userId]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Credential not found or access denied' });
    }

    logger.info(`Deleted credential ${credentialId} for user ${userId}`);

    res.json({
      success: true,
      message: 'Credential deleted successfully'
    });
  } catch (error) {
    logger.error('Delete credential failed', { error: error.message, stack: error.stack });
    res.status(500).json({ error: error.message });
  }
}

module.exports = { listCredentials, deleteCredential };
