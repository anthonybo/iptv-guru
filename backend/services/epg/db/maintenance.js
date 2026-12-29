/**
 * Clearing guide data, index and settings changes around a bulk load, and the
 * per-source counts. dropIndexes and recreateIndexes call their neighbours
 * through `this`, so use these as methods of epgDatabaseService.
 */
const logger = require('../../../config/logger');
const { pool } = require('../../postgresService');

module.exports = {
  /**
   * TRUNCATE all EPG data (fast, for full refresh)
   * This is 100x faster than DELETE for large datasets
   */
  async truncateAllEpgData() {
    try {
      logger.info('Truncating all EPG data...');

      // TRUNCATE is much faster than DELETE - it doesn't scan rows
      // CASCADE will also clear epg_programs since it has FK to epg_channels
      await pool.query('TRUNCATE TABLE epg_programs RESTART IDENTITY CASCADE');
      await pool.query('TRUNCATE TABLE epg_channels RESTART IDENTITY CASCADE');
      await pool.query('TRUNCATE TABLE epg_sources RESTART IDENTITY CASCADE');

      logger.info('All EPG data truncated successfully');
    } catch (error) {
      logger.error(`Error truncating EPG data: ${error.message}`);
      throw error;
    }
  },

  /**
   * Clear all EPG data for a source (slower, for single source refresh)
   */
  async clearSourceData(sourceId) {
    try {
      // Get counts first for the response
      const countQueries = [
        pool.query('SELECT COUNT(*) as count FROM epg_channels WHERE source_id = $1', [sourceId]),
        pool.query('SELECT COUNT(*) as count FROM epg_programs WHERE source_id = $1', [sourceId])
      ];

      const [channelsResult, programsResult] = await Promise.all(countQueries);
      const channelCount = parseInt(channelsResult.rows[0].count);
      const programCount = parseInt(programsResult.rows[0].count);

      // Delete ONLY channels and programs, KEEP the source for foreign key integrity
      await pool.query('DELETE FROM epg_programs WHERE source_id = $1', [sourceId]);
      await pool.query('DELETE FROM epg_channels WHERE source_id = $1', [sourceId]);

      return {
        deletedSource: sourceId,
        deletedChannels: channelCount,
        deletedPrograms: programCount
      };
    } catch (error) {
      logger.error(`Error clearing data for source ${sourceId}: ${error.message}`);
      throw error;
    }
  },

  /**
   * Clear all EPG data from database
   */
  async clearAllData() {
    try {
      // Delete in order: programs, channels, sources
      await pool.query('DELETE FROM epg_programs');
      await pool.query('DELETE FROM epg_channels');
      await pool.query('DELETE FROM epg_sources');

      return { success: true, message: 'All EPG data cleared' };
    } catch (error) {
      logger.error(`Error clearing all EPG data: ${error.message}`);
      throw error;
    }
  },

  /**
   * Optimize database for bulk loading
   */
  async optimizeForBulkLoad() {
    try {
      logger.info('Optimizing database for bulk load...');

      // Increase work_mem for better sort performance
      await pool.query('SET work_mem = \'256MB\'');

      // Increase maintenance_work_mem for index creation
      await pool.query('SET maintenance_work_mem = \'512MB\'');

      // Disable autovacuum during bulk load
      await pool.query('ALTER TABLE epg_channels SET (autovacuum_enabled = false)');
      await pool.query('ALTER TABLE epg_programs SET (autovacuum_enabled = false)');

      // Disable WAL for these tables (UNLOGGED) - WARNING: data loss on crash
      // await pool.query('ALTER TABLE epg_channels SET UNLOGGED');
      // await pool.query('ALTER TABLE epg_programs SET UNLOGGED');

      logger.info('Database optimized for bulk load');
    } catch (error) {
      logger.error(`Error optimizing for bulk load: ${error.message}`);
      // Don't throw - continue even if optimization fails
    }
  },

  /**
   * Restore database settings after bulk loading
   */
  async restoreAfterBulkLoad() {
    try {
      logger.info('Restoring database settings after bulk load...');

      // Re-enable autovacuum
      await pool.query('ALTER TABLE epg_channels SET (autovacuum_enabled = true)');
      await pool.query('ALTER TABLE epg_programs SET (autovacuum_enabled = true)');

      // Restore WAL if we disabled it
      // await pool.query('ALTER TABLE epg_channels SET LOGGED');
      // await pool.query('ALTER TABLE epg_programs SET LOGGED');

      // Run ANALYZE to update statistics
      await pool.query('ANALYZE epg_channels');
      await pool.query('ANALYZE epg_programs');

      logger.info('Database settings restored');
    } catch (error) {
      logger.error(`Error restoring database settings: ${error.message}`);
      // Don't throw - continue even if restoration fails
    }
  },

  /**
   * Drop indexes for bulk loading performance
   */
  async dropIndexes() {
    try {
      logger.info('Dropping EPG indexes for bulk load...');

      // Optimize database settings first
      await this.optimizeForBulkLoad();

      // Drop all non-primary key indexes
      const dropQueries = [
        // EPG Sources indexes
        'DROP INDEX IF EXISTS idx_epg_sources_name',

        // EPG Channels indexes
        'DROP INDEX IF EXISTS idx_epg_channels_source_id',
        'DROP INDEX IF EXISTS idx_epg_channels_name',
        'DROP INDEX IF EXISTS idx_epg_channels_name_lower',
        'DROP INDEX IF EXISTS idx_epg_channels_name_trgm',

        // EPG Programs indexes
        'DROP INDEX IF EXISTS idx_epg_programs_channel_id',
        'DROP INDEX IF EXISTS idx_epg_programs_source_id',
        'DROP INDEX IF EXISTS idx_epg_programs_time_range',
        'DROP INDEX IF EXISTS idx_epg_programs_start_time',
        'DROP INDEX IF EXISTS idx_epg_programs_stop_time',
        'DROP INDEX IF EXISTS idx_epg_programs_channel_time'
      ];

      for (const query of dropQueries) {
        await pool.query(query);
      }

      logger.info('EPG indexes dropped successfully');
    } catch (error) {
      logger.error(`Error dropping EPG indexes: ${error.message}`);
      throw error;
    }
  },

  /**
   * Recreate indexes after bulk loading
   */
  async recreateIndexes() {
    try {
      logger.info('Recreating EPG indexes...');

      // Recreate all indexes (same as in migration)
      const createQueries = [
        // EPG Sources
        'CREATE INDEX IF NOT EXISTS idx_epg_sources_name ON epg_sources(name)',

        // EPG Channels
        'CREATE INDEX IF NOT EXISTS idx_epg_channels_source_id ON epg_channels(source_id)',
        'CREATE INDEX IF NOT EXISTS idx_epg_channels_name ON epg_channels(name)',
        'CREATE INDEX IF NOT EXISTS idx_epg_channels_name_lower ON epg_channels(LOWER(name))',
        'CREATE INDEX IF NOT EXISTS idx_epg_channels_name_trgm ON epg_channels USING gin (name gin_trgm_ops)',

        // EPG Programs
        'CREATE INDEX IF NOT EXISTS idx_epg_programs_channel_id ON epg_programs(channel_id)',
        'CREATE INDEX IF NOT EXISTS idx_epg_programs_source_id ON epg_programs(source_id)',
        'CREATE INDEX IF NOT EXISTS idx_epg_programs_time_range ON epg_programs(channel_id, start_time, stop_time)',
        'CREATE INDEX IF NOT EXISTS idx_epg_programs_start_time ON epg_programs(start_time)',
        'CREATE INDEX IF NOT EXISTS idx_epg_programs_stop_time ON epg_programs(stop_time)',
        'CREATE INDEX IF NOT EXISTS idx_epg_programs_channel_time ON epg_programs(channel_id, start_time DESC, stop_time DESC)'
      ];

      for (const query of createQueries) {
        await pool.query(query);
      }

      // Analyze tables for query optimization (done in restoreAfterBulkLoad)
      logger.info('EPG indexes recreated successfully');

      // Restore database settings after bulk load
      await this.restoreAfterBulkLoad();
    } catch (error) {
      logger.error(`Error recreating EPG indexes: ${error.message}`);
      throw error;
    }
  },

  /**
   * Update source statistics
   */
  async updateSourceStats(sourceId, channelCount, programCount) {
    try {
      const query = `
        UPDATE epg_sources
        SET channel_count = $1,
            program_count = $2,
            last_updated = CURRENT_TIMESTAMP
        WHERE id = $3
      `;

      await pool.query(query, [channelCount, programCount, sourceId]);

      logger.info(`Updated source ${sourceId} stats: ${channelCount} channels, ${programCount} programs`);
    } catch (error) {
      logger.error(`Error updating source stats: ${error.message}`);
      throw error;
    }
  },

  /**
   * Get all channel IDs for a source (as a Set for fast lookup)
   */
  async getChannelIdsBySource(sourceId) {
    try {
      const result = await pool.query(
        'SELECT id FROM epg_channels WHERE source_id = $1',
        [sourceId]
      );
      return new Set(result.rows.map(row => row.id));
    } catch (error) {
      logger.error(`Error getting channel IDs: ${error.message}`);
      throw error;
    }
  }
};
