const logger = require('../../config/logger');
const MetricsSessions = require('./sessions');

const SPEED_OVER_MS = 10e3;
const mbps = (bytes) => ((bytes * 8) / 1e6).toFixed(2); // megabits, as internet speeds are given

/** What the metrics page reads: rates, system numbers, the snapshot, the graphs. */
class MetricsReport extends MetricsSessions {
  /** What plays in this process, for the main server (streamServer.js). */
  exportStreams() {
    const { totalSent, totalReceived, streamBandwidth } = this.bandwidthStats;
    const { total, successful, errors, byEndpoint } = this.requestStats;
    return {
      streams: [...this.activeStreams.values()], totalSent, totalReceived, bandwidth: [...streamBandwidth],
      requests: { total, successful, errors, perMinute: this.requestStats.lastMinute.length, byEndpoint: [...byEndpoint] }
    };
  }

  /** The requests answered here and, in a split setup, by the streams process. */
  requestTotals() {
    const own = this.requestStats;
    const far = this.streamsRequests || { total: 0, successful: 0, errors: 0, perMinute: 0, byEndpoint: [] };
    const byEndpoint = new Map(own.byEndpoint);
    for (const [endpoint, s] of far.byEndpoint) {
      const mine = byEndpoint.get(endpoint) || { total: 0, errors: 0 };
      byEndpoint.set(endpoint, { total: mine.total + s.total, errors: mine.errors + s.errors });
    }
    const total = own.total + far.total;
    const errors = own.errors + far.errors;
    return {
      total, errors, byEndpoint,
      successful: own.successful + far.successful,
      errorRate: total > 0 ? ((errors / total) * 100).toFixed(2) : 0,
      perMinute: own.lastMinute.length + far.perMinute
    };
  }

  /** Main server of a split setup: the streams process starts counting again too. */
  async resetStreams() {
    this.streamsRequests = null;
    if (!this.streamsUrl) return;
    await fetch(`${this.streamsUrl}/internal/metrics`, { method: 'DELETE', headers: { 'x-internal': '1' }, signal: AbortSignal.timeout(2000) });
  }

  /** Main server of a split setup: take over what the streams process counts. */
  async syncStreams() {
    if (!this.streamsUrl) return;
    try {
      const r = await fetch(`${this.streamsUrl}/internal/metrics`, { headers: { 'x-internal': '1' }, signal: AbortSignal.timeout(2000) });
      if (!r.ok) throw new Error(`answered ${r.status}`);
      const got = await r.json();
      this.activeStreams = new Map(got.streams.map((s) => [s.streamKey, s]));
      this.bandwidthStats = { totalSent: got.totalSent, totalReceived: got.totalReceived, streamBandwidth: new Map(got.bandwidth) };
      this.streamsRequests = got.requests;
    } catch (e) {
      logger.debug(`[MetricsService] streams process: ${e.message}`); // it is starting: the last numbers stay
    }
  }

  /** One stream's speed over the last seconds, in bytes a second. Quiet for longer than that: none. */
  speedOf({ sent, received, lastUpdate, marks }, now = Date.now()) {
    if (now - lastUpdate > SPEED_OVER_MS) return { sent: 0, received: 0 };
    if (!marks) return { sent: 0, received: 0 }; // from a streams process that runs older code
    const [at, sentThen, receivedThen] = marks[0];
    const seconds = Math.max(1, (now - at) / 1000);
    return { sent: (sent - sentThen) / seconds, received: (received - receivedThen) / seconds };
  }

  /** What all streams together send and receive a second. */
  getBandwidthRate() {
    const speeds = [...this.bandwidthStats.streamBandwidth.values()].map((b) => this.speedOf(b));
    const upload = speeds.reduce((n, s) => n + s.sent, 0);
    const download = speeds.reduce((n, s) => n + s.received, 0);
    return { uploadBps: Math.round(upload), downloadBps: Math.round(download), uploadMbps: mbps(upload), downloadMbps: mbps(download) };
  }

  /**
   * Get requests per minute
   */
  getRequestsPerMinute() {
    return this.requestTotals().perMinute;
  }

  /**
   * Get system metrics
   */
  getSystemMetrics() {
    const memUsage = process.memoryUsage();
    const uptime = Date.now() - this.startTime;

    return {
      memory: {
        rss: memUsage.rss,
        heapUsed: memUsage.heapUsed,
        heapTotal: memUsage.heapTotal,
        external: memUsage.external,
        rssMB: Math.round(memUsage.rss / 1024 / 1024),
        heapUsedMB: Math.round(memUsage.heapUsed / 1024 / 1024),
        heapTotalMB: Math.round(memUsage.heapTotal / 1024 / 1024),
        percentUsed: ((memUsage.heapUsed / memUsage.heapTotal) * 100).toFixed(1)
      },
      uptime: {
        ms: uptime,
        seconds: Math.floor(uptime / 1000),
        formatted: this.formatUptime(uptime)
      },
      nodejs: {
        version: process.version,
        pid: process.pid
      }
    };
  }

  /**
   * Format uptime into readable string
   */
  formatUptime(ms) {
    const seconds = Math.floor(ms / 1000);
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);

    return parts.join(' ');
  }

  /**
   * Get complete metrics snapshot
   */
  getSnapshot() {
    const bandwidthRate = this.getBandwidthRate();
    const systemMetrics = this.getSystemMetrics();
    const requests = this.requestTotals();

    // Convert active streams Map to array with formatted data
    const activeStreamsArray = Array.from(this.activeStreams.values()).map(stream => {
      const duration = Date.now() - stream.startTime;
      const bandwidth = this.bandwidthStats.streamBandwidth.get(stream.streamKey);

      return {
        streamKey: stream.streamKey,
        channel: stream.channel,
        channelId: stream.channelId,
        source: stream.source,
        sourceId: stream.sourceId,
        duration: Math.floor(duration / 1000), // seconds
        durationFormatted: this.formatUptime(duration),
        bytesTransferred: stream.bytesTransferred,
        bytesMB: (stream.bytesTransferred / 1024 / 1024).toFixed(2),
        user: stream.user,
        userId: stream.userId,
        ip: stream.ip,
        type: stream.type,
        mbps: bandwidth ? Number(mbps(this.speedOf(bandwidth).sent)) : 0,
        currentRate: bandwidth ? {
          sent: bandwidth.sent,
          received: bandwidth.received
        } : null
      };
    });

    return {
      timestamp: Date.now(),
      streams: {
        active: this.activeStreams.size,
        list: activeStreamsArray
      },
      bandwidth: {
        total: {
          sent: this.bandwidthStats.totalSent,
          received: this.bandwidthStats.totalReceived,
          sentMB: (this.bandwidthStats.totalSent / 1024 / 1024).toFixed(2),
          receivedMB: (this.bandwidthStats.totalReceived / 1024 / 1024).toFixed(2),
          sentGB: (this.bandwidthStats.totalSent / 1024 / 1024 / 1024).toFixed(2),
          receivedGB: (this.bandwidthStats.totalReceived / 1024 / 1024 / 1024).toFixed(2)
        },
        current: {
          uploadBps: bandwidthRate.uploadBps,
          downloadBps: bandwidthRate.downloadBps,
          uploadMbps: bandwidthRate.uploadMbps,
          downloadMbps: bandwidthRate.downloadMbps
        }
      },
      requests: {
        total: requests.total,
        successful: requests.successful,
        errors: requests.errors,
        errorRate: requests.errorRate,
        perMinute: requests.perMinute,
        byEndpoint: Array.from(requests.byEndpoint.entries()).map(([endpoint, stats]) => ({
          endpoint,
          total: stats.total,
          errors: stats.errors,
          errorRate: stats.total > 0 ? ((stats.errors / stats.total) * 100).toFixed(2) : 0
        }))
      },
      connections: {
        sse: this.sseConnections
      },
      system: systemMetrics
    };
  }

  /**
   * Add data point to time-series circular buffer
   */
  addToTimeSeries(type, data) {
    if (!this.timeSeries[type]) return;

    this.timeSeries[type].push(data);

    // Keep only last N points (circular buffer)
    if (this.timeSeries[type].length > this.timeSeriesMaxPoints) {
      this.timeSeries[type].shift();
    }
  }

  /**
   * Get time-series data for graphs
   */
  getTimeSeries(type, minutes = 10) {
    if (!this.timeSeries[type]) return [];

    const cutoffTime = Date.now() - (minutes * 60 * 1000);
    return this.timeSeries[type].filter(point => point.timestamp >= cutoffTime);
  }
}

MetricsReport.SPEED_OVER_MS = SPEED_OVER_MS;
module.exports = MetricsReport;
