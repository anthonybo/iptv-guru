/**
 * EPG Source Service
 * Handles EPG source management; the refresh itself is workers/epgSync.js
 */

const logger = require('../utils/logger');
const postgresService = require('./postgresService');

const { all } = require('./guideSources/catalog');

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

    return (await all(postgresService, userId ?? 0)).filter((s) => !s.removed).map((s) => {
      const known = dbSourceMap[s.url];
      const channels = known?.channel_count || 0;
      const programs = known?.program_count || 0;
      return {
        id: s.builtIn ? s.id : `user_${s.rowId}`, name: s.name, url: s.url, enabled: s.enabled, verified: s.builtIn, notes: s.notes || 'User-added source',
        last_updated: known?.last_updated || null, channel_count: channels, program_count: programs, channelCount: channels, programCount: programs, isUserSource: !s.builtIn
      };
    });
  } catch (error) {
    logger.error(`Error getting EPG sources with stats: ${error.message}`);
    throw error;
  }
};

module.exports = {
  getEpgSourcesWithStats
};
