const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');

/**
 * Validate credentials and get credential info from database
 */
async function validateCredentials(username, password) {
  try {
    const result = await postgresService.query(`
      SELECT * FROM credentials
      WHERE username = $1 AND password = $2
    `, [username, password]);

    const credential = result.rows[0];

    if (credential) {
      // Update last_used timestamp
      await postgresService.query(`
        UPDATE credentials
        SET last_used = CURRENT_TIMESTAMP
        WHERE id = $1
      `, [credential.id]);
    }

    return credential;
  } catch (error) {
    logger.error('Error validating credentials:', error);
    return null;
  }
}

module.exports = { validateCredentials };
