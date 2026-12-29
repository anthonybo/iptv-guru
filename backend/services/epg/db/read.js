/** Reading guide sources, channels, programmes and counts. */
const logger = require('../../../config/logger');
const { pool } = require('../../postgresService');

module.exports = {
  /**
   * Get EPG sources
   */
  async getSources() {
    try {
      const query = 'SELECT * FROM epg_sources ORDER BY name';
      const result = await pool.query(query);
      return result.rows;
    } catch (error) {
      logger.error(`Error getting EPG sources: ${error.message}`);
      throw error;
    }
  },

  /**
   * Get EPG channels for a source
   */
  async getChannelsBySourceId(sourceId) {
    try {
      const query = 'SELECT * FROM epg_channels WHERE source_id = $1 ORDER BY name';
      const result = await pool.query(query, [sourceId]);
      return result.rows;
    } catch (error) {
      logger.error(`Error getting EPG channels for source ${sourceId}: ${error.message}`);
      throw error;
    }
  },

  /**
   * Get all EPG channels
   */
  async getAllChannels() {
    try {
      const query = 'SELECT * FROM epg_channels ORDER BY name';
      const result = await pool.query(query);
      return result.rows;
    } catch (error) {
      logger.error(`Error getting all EPG channels: ${error.message}`);
      throw error;
    }
  },

  /**
   * Get EPG channel by ID
   */
  async getChannelById(channelId) {
    try {
      const query = `
        SELECT c.*, s.name as source_name
        FROM epg_channels c
        LEFT JOIN epg_sources s ON c.source_id = s.id
        WHERE c.id = $1
      `;

      const result = await pool.query(query, [channelId]);

      if (result.rows.length === 0) {
        return null;
      }

      const row = result.rows[0];
      return {
        id: row.id,
        sourceId: row.source_id,
        name: row.name,
        icon: row.icon,
        source_name: row.source_name || 'Unknown Source'
      };
    } catch (error) {
      logger.error(`Error getting EPG channel by ID ${channelId}: ${error.message}`);
      throw error;
    }
  },

  /**
   * Get programs for a channel within a time window
   */
  async getProgramsByChannelId(channelId, startTime, endTime) {
    try {
      // Default time window if not provided: next 24 hours
      const now = startTime || new Date();
      const tomorrow = endTime || new Date(now.getTime() + 24 * 60 * 60 * 1000);

      const query = `
        SELECT id, channel_id, title, description, categories,
               start_time AT TIME ZONE 'UTC' AS start_time, stop_time AT TIME ZONE 'UTC' AS stop_time
        FROM epg_programs
        WHERE channel_id = $1
          AND start_time <= ($3::timestamptz AT TIME ZONE 'UTC')
          AND stop_time >= ($2::timestamptz AT TIME ZONE 'UTC')
        ORDER BY epg_programs.start_time ASC
        LIMIT 100
      `;

      const result = await pool.query(query, [channelId, now, tomorrow]);
      logger.debug(`[EPG DB] getProgramsByChannelId ${channelId}: ${result.rows.length} programs (${now.toISOString()}..${tomorrow.toISOString()})`);

      return result.rows.map(program => ({
        id: program.id,
        channelId: program.channel_id,
        title: program.title,
        description: program.description,
        start: program.start_time,
        stop: program.stop_time,
        categories: program.categories
      }));
    } catch (error) {
      logger.error(`Error getting programs for channel ${channelId}: ${error.message}`);
      throw error;
    }
  },

  /**
   * Get total channel count
   */
  async getChannelCount() {
    try {
      const query = 'SELECT COUNT(*) as count FROM epg_channels';
      const result = await pool.query(query);
      return parseInt(result.rows[0].count);
    } catch (error) {
      logger.error(`Error getting channel count: ${error.message}`);
      throw error;
    }
  },

  /**
   * Get total program count
   */
  async getProgramCount() {
    try {
      const query = 'SELECT COUNT(*) as count FROM epg_programs';
      const result = await pool.query(query);
      return parseInt(result.rows[0].count);
    } catch (error) {
      logger.error(`Error getting program count: ${error.message}`);
      throw error;
    }
  },

  /**
   * Search channels by query (optimized with pg_trgm)
   */
  async searchChannels(query) {
    try {
      const searchTerm = query.toLowerCase().trim();

      // Use trigram index for fast fuzzy search
      // First try exact prefix match (fastest), then fuzzy match
      const sql = `
        SELECT c.id, c.source_id, c.name, c.icon, s.name as source_name,
               CASE
                 WHEN LOWER(c.name) = $2 THEN 1
                 WHEN LOWER(c.name) LIKE $3 THEN 2
                 ELSE 3
               END as match_priority
        FROM epg_channels c
        LEFT JOIN epg_sources s ON c.source_id = s.id
        WHERE c.name % $2 OR LOWER(c.name) LIKE $1
        ORDER BY match_priority, c.name
        LIMIT 100
      `;

      const result = await pool.query(sql, [`%${searchTerm}%`, searchTerm, `${searchTerm}%`]);

      return result.rows.map(row => ({
        id: row.id,
        sourceId: row.source_id,
        name: row.name,
        icon: row.icon,
        source_name: row.source_name || 'Unknown Source'
      }));
    } catch (error) {
      logger.error(`Error searching EPG channels with query "${query}": ${error.message}`);
      throw error;
    }
  },

  /**
   * Get EPG statistics
   */
  async getStats() {
    try {
      const queries = [
        pool.query('SELECT COUNT(*) as count FROM epg_sources'),
        pool.query('SELECT COUNT(*) as count FROM epg_channels'),
        pool.query('SELECT COUNT(*) as count FROM epg_programs')
      ];

      const [sourcesResult, channelsResult, programsResult] = await Promise.all(queries);

      return {
        sources: parseInt(sourcesResult.rows[0].count),
        channels: parseInt(channelsResult.rows[0].count),
        programs: parseInt(programsResult.rows[0].count)
      };
    } catch (error) {
      logger.error(`Error getting EPG stats: ${error.message}`);
      throw error;
    }
  }
};
