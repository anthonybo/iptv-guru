const logger = require('../../config/logger');
// Metrics persist to Postgres (migrated off the legacy sqlite store).
const postgresService = require('../postgresService');

/** Reading and writing metrics rows: the batched write queue, start-up load, clean-up. State is set in MetricsService. */
class MetricsStore {
  /**
   * Add a write operation to the queue
   * Automatically flushes if queue is full
   */
  queueWrite(query, params = []) {
    this.writeQueue.push({ query, params, timestamp: Date.now() });

    // Auto-flush if queue is getting large
    if (this.writeQueue.length >= this.maxQueueSize) {
      this.flushWriteQueue();
    }
  }

  /**
   * Flush all queued writes in a single Postgres transaction. Each
   * queued item carries PG-syntax SQL ($N placeholders, TRUE/FALSE).
   * A single failing statement aborts the whole batch (rollback) so
   * we never half-write a sampling tick.
   */
  async flushWriteQueue() {
    if (!this.ready || this.writeQueue.length === 0 || this.isProcessingQueue) {
      return;
    }

    this.isProcessingQueue = true;
    const batch = [...this.writeQueue];
    this.writeQueue = [];

    try {
      await postgresService.transaction(async (client) => {
        for (const { query, params } of batch) {
          await client.query(query, params);
        }
      });
      logger.debug(`[MetricsService] Flushed ${batch.length} writes to Postgres`);
    } catch (error) {
      logger.error('[MetricsService] Failed to flush write queue:', error.message);
    } finally {
      this.isProcessingQueue = false;
    }
  }

  /**
   * Clean up old entries from session cache
   */
  cleanupSessionCache() {
    const now = Date.now();
    for (const [sessionId, session] of this.sessionCache.entries()) {
      if (now - session.last_seen > this.sessionCacheTimeout) {
        this.sessionCache.delete(sessionId);
      }
    }
  }

  /**
   * Initialize: mark ready (Postgres pool is managed by
   * postgresService) and warm the session cache.
   */
  async initDatabase() {
    try {
      this.ready = true;
      logger.info('[MetricsService] Using Postgres for metrics');
      await this.populateSessionCache();
    } catch (error) {
      logger.error('[MetricsService] Failed to initialize:', error.message);
    }
  }

  /**
   * Populate session cache from Postgres on startup. Normalizes
   * is_active to a boolean so the in-memory filters stay consistent.
   */
  async populateSessionCache() {
    if (!this.ready) return;

    try {
      const fiveMinutesAgo = Date.now() - (5 * 60 * 1000);
      const result = await postgresService.query(
        `SELECT * FROM metrics_sessions
          WHERE is_active = TRUE AND last_seen > $1
          ORDER BY last_seen DESC`,
        [fiveMinutesAgo]
      );
      (result.rows || []).forEach((session) => {
        session.is_active = session.is_active === true;
        this.sessionCache.set(session.session_id, session);
      });
      logger.info(`[MetricsService] Loaded ${result.rows.length} active sessions into cache`);
    } catch (error) {
      logger.error('[MetricsService] Failed to populate session cache:', error.message);
    }
  }

  /**
   * Persist stream start to database (queued)
   */
  persistStreamStart(streamInfo) {
    if (!this.ready) return;

    this.queueWrite(
      `INSERT INTO metrics_streams (
        stream_key, channel_name, channel_id, source_name, source_id,
        stream_type, user_name, user_id, client_ip, start_time
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT (stream_key) DO NOTHING`,
      [
        streamInfo.streamKey,
        streamInfo.channel,
        streamInfo.channelId,
        streamInfo.source,
        streamInfo.sourceId,
        streamInfo.type,
        streamInfo.user,
        streamInfo.userId,
        streamInfo.ip,
        streamInfo.startTime
      ]
    );
  }

  /**
   * Persist stream end to database (queued)
   */
  persistStreamEnd(streamKey, endTime, durationSeconds, bytesTransferred) {
    if (!this.ready) return;

    this.queueWrite(
      `UPDATE metrics_streams
       SET end_time = $1, duration_seconds = $2, bytes_transferred = $3
       WHERE stream_key = $4`,
      [endTime, durationSeconds, bytesTransferred, streamKey]
    );
  }

  /**
   * Clean up old metrics from database
   * Keeps last 30 days of data
   */
  async cleanupOldMetrics() {
    if (!this.ready) return;

    const thirtyDaysAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);

    try {
      await postgresService.query('DELETE FROM metrics_bandwidth WHERE timestamp < $1', [thirtyDaysAgo]);
      await postgresService.query('DELETE FROM metrics_requests WHERE timestamp < $1', [thirtyDaysAgo]);
      await postgresService.query('DELETE FROM metrics_system WHERE timestamp < $1', [thirtyDaysAgo]);
      await postgresService.query(
        'DELETE FROM metrics_streams WHERE start_time < $1 AND end_time IS NOT NULL',
        [thirtyDaysAgo]
      );
      logger.info('[MetricsService] Cleaned up metrics older than 30 days');
    } catch (error) {
      logger.error('[MetricsService] Failed to cleanup old metrics:', error.message);
    }
  }
}

module.exports = MetricsStore;
