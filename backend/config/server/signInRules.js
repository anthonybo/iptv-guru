// Routes that answer only to a signed-in user, checked in one place before any router runs.
//
// The server listens on the whole network, so that other computers and the TV can watch
// through it. These routes read or change server-wide things (settings, provider logins,
// caches, background jobs) and used to answer anyone on that network.
//
// Left open on purpose, because the caller has no login to send:
//   - sign-in itself, health, network-info, TV pairing
//   - the Xtream output, whose username and password are in the URL, and live streams
//   - session create/register and the progress events of an add
// test/signInRules.test.js calls every route without a login and lists those that answer, so a
// new one has to be a decision. The stream routes guard their own: the streams process answers them.
const { authMiddleware, requireAuth } = require('../../middleware/authMiddleware');

const SIGNED_IN_ONLY = [
  '/api/settings',
  '/api/settings/:key',
  '/api/auth/cleanup-sessions',
  '/api/cache-stats',
  '/api/cache-cleanup',
  '/api/status/cleanup',
  '/api/channels/:sessionId', // stream addresses, with the provider's login in them
  '/api/channels/:sessionId/:channelId',
  '/api/channels/session/:sessionId',
  '/api/download/:sessionId',
  '/api/epg/debug/stats',
  '/api/epg/parse', // starts a guide sync
  '/api/epg-refresh/source',
  '/api/epg/:sessionId/match',
  '/api/epg/:sessionId/match/:iptvChannelId',
  '/api/epg-summary',
  '/api/epg-sync/status',
  '/api/epg-sync/run',
  '/api/iptv/provider',
  '/api/iptv/provider/:providerId',
  '/api/iptv/stats',
  '/api/iptv/:sessionId/refresh',
  '/api/iptv/:sessionId/channels',
  '/api/iptv/:sessionId/categories',
  '/api/iptv/:sessionId/match',
  '/api/live-events/event-listings/status',
  '/api/live-scores/refresh',
  '/api/live-scores/service/status',
  '/api/llm/status',
  '/api/llm/test',
  '/api/load/channels/:sessionId',
  '/api/m3u/:sessionId',
  '/api/m3u/:sessionId/categories',
  '/api/trending/live',
  '/api/trending/live/refresh',
  '/api/youtube/channel/:channelId/live',
  '/api/youtube/resolve',
  '/api/youtube/search',
];

function mountSignInRules(app) {
  app.all(SIGNED_IN_ONLY, authMiddleware, requireAuth);
}

module.exports = { mountSignInRules, SIGNED_IN_ONLY };
