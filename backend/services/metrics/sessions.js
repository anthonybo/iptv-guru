const logger = require('../../config/logger');
const MetricsStore = require('./store');

/** Who is on which page. */
class MetricsSessions extends MetricsStore {
  /**
   * Track or update a user session (uses cache + queue)
   */
  trackSession(sessionId, userId, userName, page, ip, userAgent) {
    if (!this.ready) {
      logger.warn('[MetricsService] Not initialized, skipping session tracking');
      return;
    }

    const now = Date.now();
    const cached = this.sessionCache.get(sessionId);

    if (cached) {
      cached.last_seen = now;
      cached.current_page = page;
      cached.is_active = true;

      logger.debug(`[MetricsService] Updating session (cached): ${sessionId}, page: ${page}`);
      this.queueWrite(
        `UPDATE metrics_sessions
         SET last_seen = $1, current_page = $2, is_active = TRUE, updated_at = CURRENT_TIMESTAMP
         WHERE session_id = $3`,
        [now, page, sessionId]
      );
    } else {
      logger.info(`[MetricsService] Creating new session: ${sessionId}, user: ${userName}, page: ${page}`);

      const sessionData = {
        session_id: sessionId,
        user_id: userId,
        user_name: userName,
        current_page: page,
        client_ip: ip,
        user_agent: userAgent,
        first_seen: now,
        last_seen: now,
        is_active: true
      };

      this.sessionCache.set(sessionId, sessionData);

      this.queueWrite(
        `INSERT INTO metrics_sessions (
          session_id, user_id, user_name, current_page,
          client_ip, user_agent, first_seen, last_seen
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [sessionId, userId, userName, page, ip, userAgent, now, now]
      );
    }
  }

  /**
   * Track a page view (queued)
   */
  trackPageView(sessionId, userId, page) {
    if (!this.ready) return;

    const now = Date.now();

    // Record page view
    this.queueWrite(
      `INSERT INTO metrics_page_views (session_id, user_id, page, timestamp)
       VALUES ($1, $2, $3, $4)`,
      [sessionId, userId, page, now]
    );

    // Close out the previous page's duration. Postgres can't reference
    // the target table in a subquery's UPDATE the way the old sqlite
    // form did against a correlated id, so we scope by a sub-select
    // returning the most recent open page-view for this session.
    this.queueWrite(
      `UPDATE metrics_page_views
       SET duration_seconds = ($1 - timestamp) / 1000
       WHERE id = (
         SELECT id FROM metrics_page_views
         WHERE session_id = $2 AND page <> $3 AND duration_seconds IS NULL
         ORDER BY timestamp DESC
         LIMIT 1
       )`,
      [now, sessionId, page]
    );
  }

  /**
   * Get active sessions (uses cache for performance)
   */
  getActiveSessions() {
    const fiveMinutesAgo = Date.now() - (5 * 60 * 1000);

    // Return from cache - much faster than DB query. is_active is a
    // boolean now (Postgres); tolerate a legacy 1 just in case.
    const activeSessions = Array.from(this.sessionCache.values())
      .filter(session => (session.is_active === true || session.is_active === 1) && session.last_seen > fiveMinutesAgo)
      .sort((a, b) => b.last_seen - a.last_seen);

    logger.debug(`[MetricsService] Retrieved ${activeSessions.length} active sessions from cache`);

    return activeSessions;
  }

  /**
   * Mark inactive sessions as inactive (updates cache + queues DB write)
   */
  markInactiveSessions() {
    if (!this.ready) return;

    const fiveMinutesAgo = Date.now() - (5 * 60 * 1000);

    // Update cache first
    for (const [, session] of this.sessionCache.entries()) {
      if (session.last_seen < fiveMinutesAgo) {
        session.is_active = false;
      }
    }

    // Queue database update
    this.queueWrite(
      `UPDATE metrics_sessions
       SET is_active = FALSE
       WHERE last_seen < $1 AND is_active`,
      [fiveMinutesAgo]
    );
  }
}

module.exports = MetricsSessions;
