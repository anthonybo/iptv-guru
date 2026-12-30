/**
 * Who may call what without signing in.
 *
 * The server listens on the whole network so other computers and the TV can watch through
 * it. This drives the real route table over the network address and pins both sides: the
 * protected routes refuse a caller with no login, and everything another device needs in
 * order to watch still answers. Runs on the test database (iptvguru_test).
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.POSTGRES_DB = require('./helpers/testDb');
require('dotenv').config({ quiet: true });

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const express = require('express');

// Signing in is faked at the two places the middleware asks; the rest is the real code.
const authService = require('../services/authService');
const userService = require('../services/userService');
authService.verifyToken = (t) => { if (t !== 'good') throw new Error('bad token'); return { userId: 1 }; };
userService.findSessionByToken = async (t) => (t === 'good' ? { id: 1 } : null);
userService.findUserById = async () => ({ id: 1, username: 'tester' });

// Mounting the routes starts these; nothing here may reach the internet.
require('../services/trendingChannels').startRefreshLoop = () => {};

const { SIGNED_IN_ONLY } = require('../config/server/signInRules');

let app, server, base;
const lanAddress = () => Object.values(os.networkInterfaces()).flat()
  .find((i) => i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';

before(async () => {
  app = express();
  require('../config/server/middleware')(app);
  require('../config/server/routes')(app);
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://${lanAddress()}:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await require('../services/postgresService').pool.end().catch(() => {});
  setImmediate(() => process.exit());
});

const fill = (p) => p.replace(':key', 'theme').replace(/:\w+/g, 'nosuch1');
const call = (path, opts = {}) => fetch(base + path, { signal: AbortSignal.timeout(8000), ...opts });

for (const path of SIGNED_IN_ONLY) {
  test(`${path} refuses a caller with no login, or a bad one`, async () => {
    for (const method of ['GET', 'POST', 'DELETE']) {
      assert.equal((await call(fill(path), { method })).status, 401, `${method} no login`);
    }
    const bad = await call(fill(path), { headers: { Authorization: 'Bearer nope' } });
    assert.equal(bad.status, 401, 'bad login');
  });
}

test('what is playing is not told without a login, or the session in it opens the channel list', async () => {
  for (const p of ['/api/stream/resilient/status', '/stream/resilient/status', '/api/stream/diagnostics', '/stream/diagnostics', '/api/stream/hls/status']) {
    assert.equal((await call(p)).status, 401, p);
    assert.equal((await call(`${p}?token=good`)).status, 200, p);
  }
});

test('a trailing slash, other letter case, or ?query does not get round the rule', async () => {
  for (const p of ['/api/settings/', '/API/Settings', '/api/settings?x=1', '/api/settings/theme/']) {
    assert.equal((await call(p)).status, 401, p);
  }
});

test('signed in, the protected routes answer as before', async () => {
  const headers = { Authorization: 'Bearer good' };
  const settings = await call('/api/settings', { headers });
  assert.equal(settings.status, 200);
  assert.equal((await settings.json()).success, true);
  assert.equal((await call('/api/settings?token=good')).status, 200);
  assert.equal((await call('/api/llm/status', { headers })).status, 200);
  assert.equal((await call('/api/cache-stats', { headers })).status, 200);
  const summary = await call('/api/epg-summary', { headers });
  assert.equal(summary.status, 200, 'it called a function that does not exist, so it never worked');
});

test('the debug routes are gone', async () => {
  for (const p of ['/api/debug/storage', '/api/debug/logs', '/api/load/debug-progress/abc']) {
    assert.equal((await call(p, { headers: { Authorization: 'Bearer good' } })).status, 404, p);
  }
});

test('another device can still reach what it needs to watch', async () => {
  assert.equal((await call('/api/health')).status, 200);
  assert.equal((await call('/api/network-info')).status, 200);
  assert.equal((await call('/api/session/create', { method: 'POST' })).status, 200);
  // Not 401 from the new rule: these decide for themselves, as they always did.
  assert.notEqual((await call('/api/live-scores')).status, 401);
  assert.notEqual((await call('/api/tv/pair/status/none')).status, 401);
  const xtream = await call('/api/xtream/player_api.php?username=nobody&password=nothing');
  const body = await xtream.text();
  assert.ok(!body.includes('You must be logged in'), 'the Xtream output keeps its own login');
});

test('live streams still load from a page on another address (CORS and ?token=)', async () => {
  const r = await call('/api/stream/hls/status?token=good', { headers: { Origin: 'http://192.168.1.50:3000' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const pre = await call('/api/status/cleanup', { method: 'OPTIONS', headers: {
    Origin: 'http://192.168.1.50:3000', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' } });
  assert.equal(pre.status, 204);
});

// Every route that answers a caller with no login with something other than "sign in first", also
// when that is only "you sent nothing useful". Adding one means deciding that anybody on the
// network may use it. The live streams
// go by a session id, which nothing tells a caller without a login.
const OPEN_BY_CHOICE = [
  'GET /:username/:password/:id(\\d+).:ext?',
  'GET /api/epg/:sessionId',
  'GET /api/epg/:sessionId/categories',
  'GET /api/epg/:sessionId/search',
  'GET /api/epg/:sessionId/sources',
  'GET /api/epg/channel-programs/:channelId',
  'GET /api/epg/search',
  'GET /api/health',
  'GET /api/live-scores',
  'GET /api/live-scores/:eventId',
  'GET /api/live-scores/all',
  'GET /api/network-info',
  'GET /api/session/:sessionId',
  'GET /api/social-feed/media',
  'GET /api/status',
  'GET /api/status/session/:sessionId',
  'GET /api/stream-updates/:sessionId',
  'GET /api/stream/:sessionId',
  'GET /api/stream/:sessionId/:channelId',
  'GET /api/stream/:sessionId/:channelId/:segment',
  'GET /api/stream/:sessionId/:channelId/hls.m3u8',
  'GET /api/stream/hls/:sessionId/:channelId/index.m3u8',
  'GET /api/stream/hls/:sessionId/:channelId/seg-:n.ts',
  'GET /api/stream/resilient/:sessionId/:channelId',
  'GET /api/stream/xtream/:sessionId/:type/:id',
  'GET /api/tv/pair/status/:pairId',
  'GET /api/xtream/:username/:password/:id(\\d+).:ext?',
  'GET /api/xtream/get.php',
  'GET /api/xtream/live/:username/:password/:id(\\d+).:ext?',
  'GET /api/xtream/player_api.php',
  'GET /api/xtream/xmltv.php',
  'GET /get.php',
  'GET /live/:username/:password/:id(\\d+).:ext?',
  'GET /player_api.php',
  'GET /stream/:sessionId',
  'GET /stream/:sessionId/:channelId',
  'GET /stream/:sessionId/:channelId/:segment',
  'GET /stream/:sessionId/:channelId/hls.m3u8',
  'GET /stream/resilient/:sessionId/:channelId',
  'GET /stream/xtream/:sessionId/:type/:id',
  'GET /xmltv.php',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'POST /api/auth/register',
  'POST /api/epg/init',
  'POST /api/load',
  'POST /api/logs/frontend',
  'POST /api/session/create',
  'POST /api/session/create-and-register',
  'POST /api/session/register',
  'POST /api/stream/hls/:sessionId/:channelId/release',
  'POST /api/tv/pair/start',
  'POST /api/xtream/player_api.php',
  'POST /player_api.php',
];

test('no new route is open to the whole network by accident', async () => {
  const routes = new Set();
  const prefix = (l) => (l.regexp.fast_slash ? '' : l.regexp.source
    .replace('^', '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/'));
  (function walk(stack, pre) {
    for (const l of stack) {
      if (l.route) {
        for (const p of [].concat(l.route.path)) {
          for (const m of ['get', 'post', 'put', 'patch', 'delete']) if (l.route.methods[m]) routes.add(`${m.toUpperCase()} ${pre}${p}`.replace(/\/$/, ''));
        }
      } else if (l.handle.stack) walk(l.handle.stack, pre + prefix(l));
    }
  })(app._router.stack, '');
  assert.ok(routes.size > 150, `only ${routes.size} routes found`);
  const open = [];
  await Promise.all([...routes].map(async (r) => {
    const [method, path] = r.split(' ');
    const aborter = new AbortController();
    const res = await fetch(base + fill(path), {
      method, signal: AbortSignal.any([aborter.signal, AbortSignal.timeout(20000)]),
      ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' }, body: '{}' })
    });
    aborter.abort(); // the status is all that matters; some never end
    if (res.status !== 401) open.push(r);
  }));
  assert.deepEqual(open.sort(), OPEN_BY_CHOICE);
});
