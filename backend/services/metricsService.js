/**
 * Metrics Service - Real-time traffic and system monitoring
 * Tracks streams, bandwidth, requests, and system health
 * Stores historical data in database for debugging
 */

const logger = require('../config/logger');
const MetricsReport = require('./metrics/report');

const { SPEED_OVER_MS } = MetricsReport;

class MetricsService extends MetricsReport {
  constructor() {
    super();

    // False in the streams and jobs processes: one process records the system's numbers.
    this.recordsSystem = true;
    this.streamsUrl = null; // main server of a split setup: where the streams play

    // Postgres readiness flag (pool lives in postgresService). Guards
    // every persist path until initDatabase() resolves.
    this.ready = false;
    this.initDatabase();

    // Write queue for batching database operations
    this.writeQueue = [];
    this.isProcessingQueue = false;
    this.maxQueueSize = 100; // Flush when queue hits this size

    // In-memory session cache to reduce DB queries
    this.sessionCache = new Map(); // sessionId -> session data
    this.sessionCacheTimeout = 5 * 60 * 1000; // 5 minutes

    // Active streams tracking
    this.activeStreams = new Map(); // streamKey -> { channel, source, startTime, bytesTransferred, user, ip }

    // Time-series data storage (circular buffer - last 10 minutes)
    // Stores 120 data points (1 point every 5 seconds)
    this.timeSeriesMaxPoints = 120;
    this.timeSeries = {
      bandwidth: [], // { timestamp, uploadBps, downloadBps, uploadMbps, downloadMbps }
      streams: [],   // { timestamp, count }
      requests: [],  // { timestamp, count }
      memory: []     // { timestamp, usedMB, totalMB, percent }
    };

    // Bandwidth tracking
    this.bandwidthStats = {
      totalSent: 0,
      totalReceived: 0,
      streamBandwidth: new Map() // streamKey -> { sent, received, lastUpdate }
    };

    // Request tracking
    this.requestStats = {
      total: 0,
      successful: 0,
      errors: 0,
      lastMinute: [], // Array of timestamps for rate calculation
      byEndpoint: new Map() // endpoint -> { total, errors }
    };

    // SSE connection tracking
    this.sseConnections = 0;

    // Server start time
    this.startTime = Date.now();

    // Cleanup old request timestamps every minute
    setInterval(() => this.cleanupOldRequests(), 60000).unref();

    // Sample and persist metrics every 30 seconds (reduced from 5s to reduce DB load)
    setInterval(() => this.sampleAndPersistMetrics(), 30000).unref();

    // Cleanup old time-series data from database daily
    setInterval(() => this.cleanupOldMetrics(), 24 * 60 * 60 * 1000).unref();

    // Mark inactive sessions every 2 minutes (reduced from 1m)
    setInterval(() => this.markInactiveSessions(), 120000).unref();

    // Flush write queue every 10 seconds or when it hits max size
    setInterval(() => this.flushWriteQueue(), 10000).unref();

    // Clear session cache every 5 minutes
    setInterval(() => this.cleanupSessionCache(), 5 * 60 * 1000).unref();

    logger.info('[MetricsService] Initialized with write queue batching');
  }

  /**
   * Track when a stream starts
   */
  trackStreamStart(streamKey, info) {
    const streamInfo = {
      streamKey,
      channel: info.channel || 'Unknown',
      channelId: info.channelId,
      source: info.source || 'Unknown',
      sourceId: info.sourceId,
      startTime: Date.now(),
      bytesTransferred: 0,
      user: info.user || null,
      userId: info.userId || null,
      ip: info.ip || 'Unknown',
      type: info.type || 'stream' // 'stream' or 'xtream'
    };

    this.activeStreams.set(streamKey, streamInfo);

    // Initialize bandwidth tracking for this stream
    this.bandwidthStats.streamBandwidth.set(streamKey, {
      sent: 0,
      received: 0,
      lastUpdate: Date.now(),
      marks: [[Date.now(), 0, 0]]
    });

    // Persist to database
    this.persistStreamStart(streamInfo);

    logger.debug(`[MetricsService] Stream started: ${streamKey} (${streamInfo.channel})`);
  }

  /**
   * Track when a stream ends
   */
  trackStreamEnd(streamKey, endedAt = Date.now()) {
    const streamInfo = this.activeStreams.get(streamKey);
    if (streamInfo) {
      const duration = endedAt - streamInfo.startTime;
      logger.debug(`[MetricsService] Stream ended: ${streamKey}, duration: ${Math.round(duration / 1000)}s, bytes: ${streamInfo.bytesTransferred}`);

      // Persist to database
      this.persistStreamEnd(streamKey, endedAt, Math.floor(duration / 1000), streamInfo.bytesTransferred);
    }

    this.activeStreams.delete(streamKey);
    this.bandwidthStats.streamBandwidth.delete(streamKey);
  }

  /**
   * Track bandwidth for a stream
   */
  trackBandwidth(streamKey, bytesSent, bytesReceived = 0) {
    // Update stream-specific tracking
    const streamBandwidth = this.bandwidthStats.streamBandwidth.get(streamKey);
    if (streamBandwidth) {
      streamBandwidth.sent += bytesSent;
      streamBandwidth.received += bytesReceived;
      const now = Date.now();
      streamBandwidth.lastUpdate = now;
      // Once a second, for the speed: what was sent since the oldest of these.
      const marks = streamBandwidth.marks;
      if (now - marks[marks.length - 1][0] >= 1000) {
        marks.push([now, streamBandwidth.sent, streamBandwidth.received]);
        while (marks.length > 2 && now - marks[1][0] >= SPEED_OVER_MS) marks.shift();
      }
    }

    // Update stream info
    const streamInfo = this.activeStreams.get(streamKey);
    if (streamInfo) {
      streamInfo.bytesTransferred += bytesSent;
    }

    // Update totals
    this.bandwidthStats.totalSent += bytesSent;
    this.bandwidthStats.totalReceived += bytesReceived;
  }

  /**
   * Track a request
   */
  trackRequest(endpoint, success = true) {
    this.requestStats.total++;

    if (success) {
      this.requestStats.successful++;
    } else {
      this.requestStats.errors++;
    }

    // Track timestamp for rate calculation
    this.requestStats.lastMinute.push(Date.now());

    // Track by endpoint
    if (!this.requestStats.byEndpoint.has(endpoint)) {
      this.requestStats.byEndpoint.set(endpoint, { total: 0, errors: 0 });
    }
    const endpointStats = this.requestStats.byEndpoint.get(endpoint);
    endpointStats.total++;
    if (!success) {
      endpointStats.errors++;
    }
  }

  /**
   * Track SSE connection count
   */
  updateSSECount(count) {
    this.sseConnections = count;
  }

  /**
   * Clean up old request timestamps (older than 1 minute)
   */
  cleanupOldRequests() {
    const oneMinuteAgo = Date.now() - 60000;
    this.requestStats.lastMinute = this.requestStats.lastMinute.filter(
      timestamp => timestamp > oneMinuteAgo
    );
  }

  /**
   * Reset all metrics (useful for testing)
   */
  reset() {
    this.activeStreams.clear();
    this.bandwidthStats = {
      totalSent: 0,
      totalReceived: 0,
      streamBandwidth: new Map()
    };
    this.requestStats = {
      total: 0,
      successful: 0,
      errors: 0,
      lastMinute: [],
      byEndpoint: new Map()
    };
    this.sseConnections = 0;
    this.startTime = Date.now();

    logger.info('[MetricsService] Metrics reset');
  }

  /**
   * Graceful shutdown - flush queue and close connections
   */
  async shutdown() {
    logger.info('[MetricsService] Shutting down gracefully...');

    // Flush any remaining writes. The Postgres pool itself is owned by
    // postgresService, so there's no connection to close here.
    await this.flushWriteQueue();

    logger.info('[MetricsService] Shutdown complete');
  }

  /**
   * Sample current metrics and persist to database
   * Called every 5 seconds
   */
  async sampleAndPersistMetrics() {
    if (!this.recordsSystem) return;
    await this.syncStreams();
    const timestamp = Date.now();
    const bandwidthRate = this.getBandwidthRate();
    const systemMetrics = this.getSystemMetrics();

    // Add to circular buffers
    this.addToTimeSeries('bandwidth', {
      timestamp,
      uploadBps: bandwidthRate.uploadBps,
      downloadBps: bandwidthRate.downloadBps,
      uploadMbps: parseFloat(bandwidthRate.uploadMbps),
      downloadMbps: parseFloat(bandwidthRate.downloadMbps)
    });

    this.addToTimeSeries('streams', {
      timestamp,
      count: this.activeStreams.size
    });

    this.addToTimeSeries('requests', {
      timestamp,
      count: this.getRequestsPerMinute()
    });

    this.addToTimeSeries('memory', {
      timestamp,
      usedMB: systemMetrics.memory.heapUsedMB,
      totalMB: systemMetrics.memory.heapTotalMB,
      percent: parseFloat(systemMetrics.memory.percentUsed)
    });

    // Persist to database (queued for batching)
    if (this.ready) {
      // Bandwidth metrics
      this.queueWrite(
        `INSERT INTO metrics_bandwidth (
          timestamp, upload_bps, download_bps, upload_mbps, download_mbps,
          total_sent_bytes, total_received_bytes, active_streams
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          timestamp,
          bandwidthRate.uploadBps,
          bandwidthRate.downloadBps,
          parseFloat(bandwidthRate.uploadMbps),
          parseFloat(bandwidthRate.downloadMbps),
          this.bandwidthStats.totalSent,
          this.bandwidthStats.totalReceived,
          this.activeStreams.size
        ]
      );

      // Request metrics
      const requests = this.requestTotals();

      this.queueWrite(
        `INSERT INTO metrics_requests (
          timestamp, total_requests, successful_requests, failed_requests,
          requests_per_minute, error_rate
        ) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          timestamp,
          requests.total,
          requests.successful,
          requests.errors,
          requests.perMinute,
          parseFloat(requests.errorRate)
        ]
      );

      // System metrics
      this.queueWrite(
        `INSERT INTO metrics_system (
          timestamp, memory_used_mb, memory_total_mb, memory_percent,
          heap_used_mb, heap_total_mb, uptime_seconds, nodejs_version
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          timestamp,
          systemMetrics.memory.rssMB,
          systemMetrics.memory.heapTotalMB,
          parseFloat(systemMetrics.memory.percentUsed),
          systemMetrics.memory.heapUsedMB,
          systemMetrics.memory.heapTotalMB,
          systemMetrics.uptime.seconds,
          systemMetrics.nodejs.version
        ]
      );
    }
  }
}

// Singleton instance
const metricsService = new MetricsService();

module.exports = metricsService;
