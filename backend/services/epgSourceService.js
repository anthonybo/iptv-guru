/**
 * EPG Source Service
 * Handles EPG source management; the refresh itself is workers/epgSync.js
 */

const logger = require('../utils/logger');
const postgresService = require('./postgresService');

// Load EPG sources from config file (single source of truth)
const EPG_SOURCES_CONFIG = require('../config/epg_sources.json');

/**
 * Get only enabled sources (including user-added sources)
 */
async function getEnabledEpgSources() {
  // Get config-based sources
  const configSources = EPG_SOURCES_CONFIG.sources
    .filter(source => source.enabled)
    .map(source => source.url);

  // Get user-added sources from database
  try {
    const result = await postgresService.query(
      'SELECT url FROM user_epg_sources WHERE enabled = true'
    );
    const userSources = result.rows || [];

    if (userSources && userSources.length > 0) {
      const userUrls = userSources.map(s => s.url);
      logger.info(`[EPG Sources] Adding ${userUrls.length} user EPG sources to bulk refresh`);
      return [...configSources, ...userUrls];
    }
  } catch (err) {
    logger.warn(`[EPG Sources] Could not load user EPG sources: ${err.message}`);
  }

  return configSources;
}

/**
 * Get all sources (including disabled ones) with metadata
 */
function getAllEpgSourcesWithMetadata() {
  return EPG_SOURCES_CONFIG.sources;
}

/**
 * Get all EPG sources with database stats merged in
 */
const getEpgSourcesWithStats = async (userId = null) => {
  try {
    // Get sources from the database (PostgreSQL)
    const result = await postgresService.query(`
      SELECT id, name, url, last_updated, channel_count, program_count
      FROM epg_sources
    `);
    const dbSources = result.rows;

    // Create a map of database sources by URL for quick lookup
    const dbSourceMap = {};
    dbSources.forEach(source => {
      if (source.url) {
        dbSourceMap[source.url] = source;
      }
    });

    // Merge config sources with database data
    const allSourcesMetadata = getAllEpgSourcesWithMetadata();
    const sources = allSourcesMetadata.map((configSource, index) => {
      const dbSource = dbSourceMap[configSource.url];

      return {
        id: dbSource?.id || `source_${index + 1}`,
        name: configSource.name || dbSource?.name || configSource.url.split('/').pop(),
        url: configSource.url,
        enabled: configSource.enabled,
        verified: configSource.verified,
        notes: configSource.notes,
        last_updated: dbSource?.last_updated || null,
        channel_count: dbSource?.channel_count || 0,
        program_count: dbSource?.program_count || 0,
        channelCount: dbSource?.channel_count || 0,
        programCount: dbSource?.program_count || 0,
        isUserSource: false
      };
    });

    // Add user EPG sources if authenticated
    if (userId) {
      const userSourcesResult = await postgresService.query(`
        SELECT id, url, name, enabled, created_at, updated_at
        FROM user_epg_sources
        WHERE user_id = $1
        ORDER BY created_at DESC
      `, [userId]);
      const userSources = userSourcesResult.rows || [];

      // Add user sources to the list
      userSources.forEach(userSource => {
        const dbSource = dbSourceMap[userSource.url];

        const channelCount = dbSource?.channel_count || 0;
        const programCount = dbSource?.program_count || 0;
        const lastUpdated = dbSource?.last_updated || null;

        sources.push({
          id: `user_${userSource.id}`,
          name: userSource.name,
          url: userSource.url,
          enabled: Boolean(userSource.enabled),
          verified: false,
          notes: 'User-added source',
          last_updated: lastUpdated,
          channel_count: channelCount,
          program_count: programCount,
          channelCount: channelCount,
          programCount: programCount,
          isUserSource: true,
          created_at: userSource.created_at,
          updated_at: userSource.updated_at
        });
      });
    }

    return sources;
  } catch (error) {
    logger.error(`Error getting EPG sources with stats: ${error.message}`);
    throw error;
  }
};

module.exports = {
  getEnabledEpgSources,
  getAllEpgSourcesWithMetadata,
  getEpgSourcesWithStats
};
