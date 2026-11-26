// Global middleware, in mount order: CORS, body parsers, access logging,
// metrics, timeouts, cache dirs, and the /api/channels session check.
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const path = require('path');
const fs = require('fs');
const logger = require('../logger');
const sessionStorage = require('../../utils/session');
const BACKEND_DIR = path.join(__dirname, '..', '..');

module.exports = function setupMiddleware(app) {
  // Middleware
  app.use(cors());
  app.use(express.json({ limit: '50mb' })); // Increase JSON size limit
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // Suppress access logging for high-frequency polling endpoints. These
  // log lines aren't useful for diagnostics (the interesting state lives
  // in the per-stream lifecycle logs we emit elsewhere) and they drown
  // out everything else — HLS playlist polling alone produced ~9.5k
  // lines per session, ~60% of the entire log file.
  //
  // Match by prefix; query strings and IDs are ignored.
  const NOISY_LOG_PREFIXES = [
    '/api/stream/hls/',          // hls.js polls index.m3u8 every ~2s + many segs
    '/api/logs/frontend',        // frontend log relay — body is logged separately
    '/api/live-scores',          // ticker poll every 60s per client
    '/api/multiview',            // multi-view state checks
    '/api/iptv/sources',         // source-list refreshes
    '/api/status/session',       // session validation pings
    '/api/metrics/page-view'     // page-view beacons (handler logs them itself)
  ];
  const isNoisyRequest = (req) => {
    const path = req.originalUrl?.split('?')[0] || req.path || '';
    return NOISY_LOG_PREFIXES.some((p) => path.startsWith(p));
  };

  // Morgan HTTP access log — skips noisy paths only on 2xx. 4xx/5xx on
  // the same paths still log so we don't lose visibility on real errors
  // (e.g. hls.js requesting a segment that ffmpeg's rolling window has
  // already deleted — that 404 IS the diagnostic we need).
  app.use(morgan(':method :url :status :res[content-length] - :response-time ms', {
    stream: logger.stream,
    skip: (req, res) => isNoisyRequest(req) && res.statusCode < 400
  }));

  // Add proper middleware for attaching logger to req
  app.use((req, res, next) => {
    req.logger = logger;
    next();
  });

  // Custom [REQUEST] log — same skip rule.
  app.use((req, res, next) => {
    if (!isNoisyRequest(req)) {
      logger.info(`[REQUEST] ${req.method} ${req.originalUrl} from ${req.ip}`);
    }

    // Response body is logged at debug level only; doesn't show up in
    // the normal log stream but still useful when DEBUG is on. Skip the
    // noisy paths there too so a debug session isn't drowned either.
    if (!isNoisyRequest(req)) {
      const originalSend = res.send;
      res.send = function(data) {
        logger.debug(`RESPONSE: ${req.method} ${req.originalUrl} - Status: ${res.statusCode}`, {
          responseData: typeof data === 'string' && data.length < 1000 ? data : 'Too large to log'
        });
        return originalSend.apply(this, arguments);
      };
    }

    next();
  });

  // Add metrics tracking middleware
  const metricsService = require('../../services/metricsService');
  app.use((req, res, next) => {
    // Track request metrics
    const originalSend = res.send;
    const originalJson = res.json;
    const originalEnd = res.end;

    const trackRequest = () => {
      const success = res.statusCode < 400;
      const endpoint = req.route ? req.route.path : req.path;
      metricsService.trackRequest(endpoint, success);
    };

    res.send = function(...args) {
      trackRequest();
      return originalSend.apply(this, args);
    };

    res.json = function(...args) {
      trackRequest();
      return originalJson.apply(this, args);
    };

    res.end = function(...args) {
      trackRequest();
      return originalEnd.apply(this, args);
    };

    next();
  });

  // Set up global error handling middleware
  app.use((req, res, next) => {
    try {
      next();
    } catch (error) {
      logger.error(`Global error handler caught: ${error.message}`, { 
        stack: error.stack,
        path: req.path,
        method: req.method
      });
      res.status(500).json({ error: 'Internal server error', message: error.message });
    }
  });

  // Configure memory management for large requests.
  //
  // The 5-minute timeout that was here previously was killing
  // refresh-account-info responses mid-INSERT. Large Xtream providers
  // like cloudserver4kpremium.org ship 50k+ channels, and the
  // pg_trgm GIN index on iptv_channels.name means each batch insert
  // takes longer than the upstream fetch — total request duration
  // regularly hits 8-13 minutes per source. The hard 5-min cap fired
  // before the insert finished, the frontend got a 500 (even though
  // the backend INSERT continued and eventually completed), and the
  // frontend's retry kicked off a SECOND concurrent insert that
  // duplicated the work. See logs from 2026-05-15 10:04 showing every
  // "Saved N channels for source X" line written twice for sources
  // 227/228.
  //
  // 20 minutes leaves plenty of headroom for the slowest insert path
  // we've measured while still bounding genuinely-hung requests.
  app.use((req, res, next) => {
    req.setTimeout(20 * 60 * 1000); // 20 min for the entire request
    res.setTimeout(20 * 60 * 1000);
    next();
  });

  // Add cache directory initialization before loading EPG data
  // Remove duplicate declarations of path and fs
  // const path = require('path'); - already declared at the top
  // const fs = require('fs'); - already declared at the top

  // Initialize cache directories
  const cacheDir = path.join(BACKEND_DIR, 'cache');
  if (!fs.existsSync(cacheDir)) {
    logger.info(`Creating cache directory: ${cacheDir}`);
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  const chunksDir = path.join(cacheDir, 'chunks');
  if (!fs.existsSync(chunksDir)) {
    logger.info(`Creating chunks directory: ${chunksDir}`);
    fs.mkdirSync(chunksDir, { recursive: true });
  }

  // NO startup in-memory EPG load. This used to call loadAllExternalEPGs()
  // 10s after boot, and it was the single largest memory consumer in the app:
  // ~4.3GB of retained heap (RSS ~3.9GB) on every cold start with a stale cache.
  //
  // Why it was so expensive: loadAllExternalEPGs fans out over all sources with
  // Promise.all, and each one runs epgStreamParser.parseEpgStream, which holds
  // every channel AND every programme of the whole feed in memory at once.
  // epg_ripper_ALL_SOURCES1 alone is 1.86GB of XML → 26,675 channels and
  // 2,679,469 programme objects. Six of those parses ran concurrently.
  //
  // Why it was pointless: every URL in EXTERNAL_EPG_URLS is already a subset of
  // config/epg_sources.json, which the background sync (workers/epgSync.js)
  // streams into Postgres.
  // That path flushes to the DB in batches and stays flat regardless of feed
  // size. Runtime EPG reads all go through epgQueryService against Postgres, and
  // the parsed programmes this path built were discarded by the caller — the only
  // artifact it left was a `<md5>_channels.json` cache that nothing but
  // loadSingleEpgSource itself ever read.
  //
  // To force an EPG ingest now, POST /api/epg-sync/run (or run
  // `node workers/epgSync.js` from backend/).

  // Add middleware to validate session IDs
  app.use(['/api/channels/:sessionId', '/api/channels/:sessionId/categories'], (req, res, next) => {
    const { sessionId } = req.params;
  
    if (!sessionId || sessionId === 'null' || sessionId === 'undefined') {
      logger.warn(`Invalid session ID received: ${sessionId}`);
      return res.status(400).json({ 
        error: 'Invalid session', 
        message: 'A valid session ID is required',
        code: 'INVALID_SESSION'
      });
    }
  
    // Check in BOTH session systems
    const sessionExists = sessionStorage.getSession(sessionId) || 
                          (app.locals.sessions && app.locals.sessions[sessionId]);
                        
    if (!sessionExists) {
      logger.warn(`Session not found in either storage system: ${sessionId}`);
    
      // Try to create the session instead of failing
      try {
        logger.info(`Auto-creating missing session: ${sessionId}`);
      
        // Create in sessionStorage
        sessionStorage.createSession(sessionId, {
          channels: [],
          categories: []
        });
      
        // Create in app.locals.sessions
        if (!app.locals.sessions[sessionId]) {
          app.locals.sessions[sessionId] = {
            id: sessionId,
            created: new Date(),
            lastAccessed: new Date(),
            clients: [],
            channels: [],
            categories: []
          };
        }
      
        // Continue now that we've created the session
        return next();
      } catch (error) {
        logger.error(`Failed to auto-create session ${sessionId}: ${error.message}`);
        return res.status(404).json({
          error: 'Session not found', 
          message: 'The requested session does not exist and could not be created',
          code: 'SESSION_NOT_FOUND'
        });
      }
    }
  
    next();
  });
};
