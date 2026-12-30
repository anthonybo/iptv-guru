// Route mounting (ORDER MATTERS: Express matches in mount order) plus the
// health / network-info / cache endpoints.
const path = require('path');
const fs = require('fs');
const logger = require('../logger');
const { CACHE_DIR } = require('../constants');
const BACKEND_DIR = path.join(__dirname, '..', '..');

module.exports = function mountRoutes(app) {
  // Clear require cache for routes in development to ensure fresh code loads
  if (process.env.NODE_ENV === 'development' || process.env.DEBUG === 'true') {
    const routesToClear = [
      './routes/liveEvents',
      './routes/epg',
      './routes/xtream'
    ];

    routesToClear.forEach(route => {
      const fullPath = require.resolve(route, { paths: [BACKEND_DIR] });
      if (require.cache[fullPath]) {
        logger.info(`Clearing require cache for ${route}`);
        delete require.cache[fullPath];
      }
    });
  }

  // Import routes
  const authRoutes = require('../../routes/auth');
  const channelRoutes = require('../../routes/channels');
  const epgRoutes = require('../../routes/epg');
  const streamRoutes = require('../../routes/stream');
  const xtreamRoutes = require('../../routes/xtream');
  const loadRoute = require('../../routes/load');
  const downloadRoute = require('../../routes/download');
  const apiRoutes = require('../../routes/api');
  const indexRouter = require('../../routes/index');
  const m3uRouter = require('../../routes/m3u');
  let settingsRouter = require('../../routes/settings');
  const iptvRoutes = require('../../routes/iptv');
  const iptvSourcesRoutes = require('../../routes/iptvSources');
  const liveEventsRoutes = require('../../routes/liveEvents');
  const multiviewRoutes = require('../../routes/multiview');
  const favoritesRoutes = require('../../routes/favorites');
  const commercialProfileRoutes = require('../../routes/commercialProfile');
  const vodRoutes = require('../../routes/vod');
  const vodStreamRoutes = require('../../routes/vodStream');
  const metricsRoutes = require('../../routes/metrics');
  const aiMatchingRoutes = require('../../routes/aiMatching');
  const logsRoutes = require('../../routes/logs');
  const userLocationsRoutes = require('../../routes/userLocations');
  const liveScoresRoutes = require('../../routes/liveScores');
  const trendingChannelsRoutes = require('../../routes/trendingChannels');
  const trendingChannelsService = require('../../services/trendingChannels');

  // In case settings.js is missing or has errors, provide a fallback
  if (!settingsRouter || typeof settingsRouter !== 'function') {
    logger.warn('Settings router not found or invalid, using fallback');
    // Create an Express router as a fallback
    const express = require('express');
    const fallbackRouter = express.Router();
  
    // Basic endpoints to prevent crashes
    fallbackRouter.get('/', (req, res) => {
      res.json({ message: 'Settings API - Fallback Mode' });
    });
  
    fallbackRouter.get('/:key', (req, res) => {
      res.json({ key: req.params.key, value: null, fallback: true });
    });
  
    fallbackRouter.post('/:key', (req, res) => {
      res.json({ success: true, message: 'Setting saved (fallback mode)', key: req.params.key });
    });
  
    // Missing OR invalid (the check above): use the fallback either way. This
    // used to test only `!settingsRouter` and reassign a const, so a bad
    // settings.js crashed startup instead of falling back (review, 2026-11-25).
    logger.info('Using fallback settings router');
    settingsRouter = fallbackRouter;
  }

  // First, so nothing below can answer these without a login.
  require('./signInRules').mountSignInRules(app);

  // Use routes
  app.use('/api/auth', authRoutes);
  app.use('/api/channels', channelRoutes);
  app.use('/api/epg', epgRoutes);
  // HLS-for-player router must come before the generic /api/stream router so
  // /api/stream/hls/* doesn't get swallowed by the catch-all `:sessionId/:channelId`
  // segment serving in stream.js (which is for Chromecast).
  app.use('/api/stream/hls', require('../../routes/streamHls'));
  app.use('/api/stream', streamRoutes);
  app.use('/api/xtream', xtreamRoutes);
  // The user's own provider work (checks, adds, tests, refreshes) comes first:
  // marking these stops background stream testing at once (services/foregroundWork).
  const foregroundWork = require('../../services/foregroundWork');
  app.post([
    '/api/load',
    '/api/iptv/check-account',
    '/api/iptv/sources/:sourceId/test-streams',
    '/api/iptv/sources/:sourceId/refresh-account-info',
    '/api/iptv/sources/:sourceId/refresh-vod',
    '/api/source-refresh',
  ], foregroundWork.middleware);
  app.use('/api/load', loadRoute);
  app.use('/api/tv-lists', require('../../routes/tvLists')); // My channels: the user's own lists, one TV login each
  app.use('/api/tv-server', require('../../routes/tvServer')); // the small computer that serves those lists to TVs
  app.use('/api/download', downloadRoute);
  app.use('/api', apiRoutes);
  app.use('/api', indexRouter);
  app.use('/api/m3u', m3uRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/iptv', iptvRoutes);
  app.use('/api/iptv', iptvSourcesRoutes); // Multi-IPTV source management
  app.use('/api/iptv', require('../../routes/accountCheck')); // bulk add's read-only account check
  app.use('/api/tools', require('../../routes/tools')); // Add IPTV Source's Decode: base64 layers, paste.sh
  app.use('/api/channel-catalog', require('../../routes/channelCatalog')); // Channels page: faceted table, filter counts, feed tests
  app.use('/api/top-accounts', require('../../routes/topAccounts')); // My IPTV Sources: Top accounts dock and its stream tests
  app.use('/api/source-stats', require('../../routes/sourceStats')); // My IPTV Sources map: channels, HD, 4K, movies, shows per account
  app.use('/api/tv', require('../../routes/tv')); // Pairing Guru Home (Fire TV) with an account
  app.use('/api/dashboard', require('../../routes/dashboard')); // Dashboard page: everything at a glance
  app.use('/api/ui-prefs', require('../../routes/uiPrefs')); // a login's chosen themes and views
  app.use('/api/storage', require('../../routes/storage')); // Storage page: what is kept, how big, cleaning up
  app.use('/api/epg-sources', require('../../routes/epgSources')); // EPG page: guide sources, their numbers, add and remove
  app.use('/api/epg-sync', require('../../routes/epgSync')); // background EPG sync status + Update now
  app.use('/api/source-refresh', require('../../routes/sourceRefresh')); // channel/movie/series refreshes as a server-side job
  app.use('/api/guide', require('../../routes/guide')); // TV guide lineup + listings
  app.use('/api/live-events', liveEventsRoutes); // Live sports events management
  app.use('/api/multiview', multiviewRoutes); // Multiview streams management
  app.use('/api/favorites', favoritesRoutes); // Per-user channel favorites for fast multi-view tile fill
  app.use('/api/commercial-profile', commercialProfileRoutes); // Per-user, per-channel commercial detection profile + FP learning
  app.use('/api/commercial', require('../../routes/commercial')); // Server-side ad detector control (start/stop per channel) — audio-fingerprint matching over SSE
  app.use('/api/vod', vodRoutes); // VOD browse: /movies, /series, /series/:id/episodes (lazy)
  app.use('/api/vod-stream', vodStreamRoutes); // VOD playback proxy: /movie/:id and /episode/:id with byte-range
  app.use('/api/metrics', metricsRoutes); // Real-time metrics and monitoring
  app.use('/api/ai-matching', aiMatchingRoutes); // AI channel-matching toggle + stats
  app.use('/api/logs', logsRoutes); // Frontend logging endpoint
  app.use('/api/user/locations', userLocationsRoutes); // User locations for local news
  app.use('/api/live-scores', liveScoresRoutes); // Live sports scores
  app.use('/api/trending', trendingChannelsRoutes); // Live trending TV channels (YT/Twitch/Reddit/Bsky composite)
  app.use('/api/youtube', require('../../routes/youtube')); // YouTube channel resolve/search/favorites + live HLS for multi-view tiles
  app.use('/api/llm',     require('../../routes/llm'));     // LLM provider rotation status + smoke test
  app.use('/api/breaking-events', require('../../routes/breakingEvents')); // Real-time real-world events (fires, pursuits, weather, breaking news) with channel hints
  app.use('/api/social-feed', require('../../routes/socialFeed')); // Realtime X/Twitter hashtag feed for the multiview "Live chatter" side panel
  trendingChannelsService.startRefreshLoop();

  // Initialise the LLM provider registry once on boot. Cheap (no network
  // calls) — just reads env vars and builds the in-memory rotation list.
  // Features that depend on LLM (breaking-events synthesis, etc.) call
  // isLlmReady() before invoking generateCompletion().
  require('../../services/llm/client').initLlm();

  // Create dedicated SSE route for real-time updates
  app.use('/api/stream-updates', require('../../routes/sse'));

  // Import routes for streaming
  app.use('/stream', require('../../routes/stream'));

  // The same lists at the root, where TV apps look when given only this server's address.
  app.use(xtreamRoutes);

  // Health check endpoint
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      uptime: process.uptime(),
      memoryUsage: process.memoryUsage(),
      timestamp: new Date().toISOString()
    });
  });

  // Get server network IP address (for Chromecast support)
  app.get('/api/network-info', (req, res) => {
    try {
      const os = require('os');
      const networkInterfaces = os.networkInterfaces();
      const addresses = [];

      // Find all non-internal IPv4 addresses
      Object.keys(networkInterfaces).forEach(interfaceName => {
        networkInterfaces[interfaceName].forEach(iface => {
          if (iface.family === 'IPv4' && !iface.internal) {
            addresses.push({
              interface: interfaceName,
              address: iface.address,
              netmask: iface.netmask
            });
          }
        });
      });

      // Return the first valid address, or localhost if none found
      const primaryAddress = addresses.length > 0 ? addresses[0].address : 'localhost';

      res.json({
        primaryAddress,
        allAddresses: addresses,
        hostname: os.hostname()
      });
    } catch (error) {
      logger.error(`Error getting network info: ${error.message}`);
      res.status(500).json({ error: error.message });
    }
  });

  // Cache stats endpoint
  app.get('/api/cache-stats', (req, res) => {
    try {
      const { getDirSize, formatSize } = require('../../utils/cacheCleanup');
      const cacheSize = getDirSize(CACHE_DIR);
    
      res.json({
        cacheDirectory: CACHE_DIR,
        cacheSize: cacheSize,
        cacheSizeFormatted: formatSize(cacheSize),
        fileCount: fs.readdirSync(CACHE_DIR).length
      });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Cache cleanup endpoint (admin use)
  app.post('/api/cache-cleanup', (req, res) => {
    try {
      const { cleanupExpiredCache } = require('../../utils/cacheCleanup');
      const maxAgeDays = req.body.maxAgeDays || 7;
    
      const result = cleanupExpiredCache(maxAgeDays);
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
};
