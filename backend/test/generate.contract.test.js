/**
 * Generated Xtream logins (routes/generate.js): the saved playlist, what gets
 * published for the guide, and the LIVE marking of placeholder programmes, for
 * both "generate" and "update all". Written against the single-file version
 * before it was split up.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.BASE_URL = 'http://box.local:5001';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const H = require('./helpers/streamHarness');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'generate-'));
require('../config/constants').UPLOADS_DIR = tmp; // read when the router loads

let user = { id: 7 };
const auth = H.stub('middleware/authMiddleware', { authMiddleware: function authMiddleware(req, _res, next) { req.user = user; next(); } });
let saved = [];
const queries = [];
H.stub('services/postgresService', {
  query: async (sql, params) => {
    const s = sql.replace(/\s+/g, ' ').trim();
    queries.push({ sql: s, params });
    if (/^INSERT INTO credentials/.test(s)) return { rows: [{ id: 55 }] };
    if (/FROM epg_programs/.test(s)) return { rows: [{ channel_id: 'news.us', title: 'Real', start: '20260101000000 +0000', stop: '20260101010000 +0000', description: 'D', category: 'News' }] };
    if (/^DELETE FROM credentials/.test(s)) return { rowCount: params[0] === 'mine' ? 1 : 0 };
    if (/^SELECT/.test(s)) return { rows: saved };
    return { rows: [], rowCount: 1 };
  }
});
let matched = [];
H.stub('services/epgMatchService', { getMatchedChannelRows: async () => matched });
let events = [];
H.stub('services/liveEventsService', { getAllEvents: async () => events });
const published = [];
let publishFails = false;
H.stub('services/publishedEpgService', {
  publishEpgForCredential: async (...args) => { if (publishFails) throw new Error('no table'); published.push(args); }
});

const router = require('../routes/generate');
let server; let base;
const call = async (method, p = '') => { const r = await fetch(base + p, { method }); return [r.status, await r.json()]; };
const dummy = (id, name, extra = {}) => ({ iptv_channel_id: id, name, use_dummy_epg: true, enable_live_prefix: true, ...extra });

before(async () => {
  const app = express();
  app.use('/api/generate', router);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}/api/generate`;
});
beforeEach(() => { user = { id: 7 }; saved = []; matched = []; events = []; queries.length = 0; published.length = 0; publishFails = false; });
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(process.exitCode || 0), 100).unref(); });

test('routes and their order, all behind the sign-in step', () => {
  assert.deepStrictEqual(H.routesOf(router), ['USE authMiddleware', 'GET /', 'DELETE /:credentialId', 'POST /', 'POST /update-all']);
  assert.strictEqual(router.stack[0].handle, auth.authMiddleware);
});

test('signed out: 401 everywhere', async () => {
  user = null;
  for (const [m, p] of [['GET', ''], ['DELETE', '/x'], ['POST', ''], ['POST', '/update-all']]) {
    assert.deepEqual(await call(m, p), [401, { error: 'Authentication required' }]);
  }
  assert.equal(queries.length, 0);
});

test('list and delete', async () => {
  saved = [{ id: 1, username: 'u', password: 'p', created_at: 'c', last_accessed: null }];
  assert.deepEqual(await call('GET'), [200, { count: 1, credentials: [{
    id: 1, username: 'u', password: 'p', created_at: 'c', last_accessed: null, credential_id: 'u',
    xtreamUrl: 'http://box.local:5001/api/xtream',
    xtreamEpgUrl: 'http://box.local:5001/api/xtream/xmltv.php?username=u&password=p',
    m3uUrl: 'http://box.local:5001/api/xtream/get.php?username=u&password=p&type=m3u_plus&output=ts'
  }] }]);
  assert.deepEqual(await call('DELETE', '/mine'), [200, { success: true, message: 'Credential deleted successfully' }]);
  assert.deepEqual(queries.at(-1).params, ['mine', 7]);
  assert.deepEqual(await call('DELETE', '/other'), [404, { error: 'Credential not found or access denied' }]);
});

const CHANNELS = [
  { iptv_channel_id: 'xtream_1', epg_channel_id: 'news.us', name: 'News', logo_url: 'http://l/n.png', group_title: 'US', stream_url: 'http://secret/1' },
  dummy('id/2', 'Loop', { group_title: null })
];
const playlist = (u, p) => ['#EXTM3U',
  '#EXTINF:-1 tvg-id="news.us" tvg-name="News" tvg-logo="http://l/n.png" group-title="US",News',
  `http://box.local:5001/api/xtream/stream/xtream_1?username=${u}&password=${p}`,
  '#EXTINF:-1 tvg-id="" tvg-name="Loop" tvg-logo="" group-title="Matched Channels",Loop',
  `http://box.local:5001/api/xtream/stream/id%2F2?username=${u}&password=${p}`].join('\n');
const checkPublished = ([credentialId, userId, channels, programs], expectedId) => {
  assert.deepEqual([credentialId, userId, channels.length, programs.length], [expectedId, 7, 2, 1 + 56]);
  assert.deepEqual(channels[1], {
    iptv_channel_id: 'id/2', epg_channel_id: undefined, use_dummy_epg: 1, name: 'Loop', logo: undefined, url: undefined, group_title: null,
    enable_live_prefix: 1, source_id: undefined, source_name: undefined, source_url: undefined, source_username: undefined,
    source_password: undefined, source_type: undefined, auto_detect_live: 0
  });
  assert.deepEqual(programs[0], {
    channel_id: 'news.us', title: 'Real', start: '20260101000000 +0000', stop: '20260101010000 +0000', description: 'D', category: 'News',
    iptv_channel_id: 'xtream_1', epg_channel_id: 'news.us', channel_name: 'News', logo_url: 'http://l/n.png'
  });
  const { start, stop, ...first } = programs[1];
  assert.deepEqual(first, {
    channel_id: 'dummy_id/2', title: 'Loop', description: 'Streaming on Loop', category: 'Live TV', iptv_channel_id: 'id/2',
    epg_channel_id: 'dummy_id/2', channel_name: 'Loop', logo_url: undefined
  });
  const d = new Date(); const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  assert.match(start, new RegExp(`^${day}000000 [+-]\\d{4}$`));
  assert.match(stop, new RegExp(`^${day}030000 [+-]\\d{4}$`));
};

test('generate: playlist on disk, login stored, guide published', async () => {
  assert.deepEqual(await call('POST'), [400, { error: 'No matched channels found. Please match channels in the Guide first.', matchCount: 0 }]);
  matched = CHANNELS;
  const [status, body] = await call('POST');
  assert.equal(status, 200);
  const { username: u, password: p } = body;
  const file = queries.find((q) => /^INSERT INTO credentials/.test(q.sql)).params;
  assert.deepEqual(file.slice(0, 3), [7, u, p]);
  assert.equal(path.dirname(file[3]), tmp);
  assert.equal(fs.readFileSync(file[3], 'utf8'), playlist(u, p));
  const id = path.basename(file[3], '.m3u');
  assert.match(id, /^7_\d+$/);
  assert.deepEqual(body, {
    xtreamUrl: 'http://box.local:5001/api/xtream',
    xtreamEpgUrl: `http://box.local:5001/api/xtream/xmltv.php?username=${u}&password=${p}`,
    m3uUrl: `http://box.local:5001/api/xtream/get.php?username=${u}&password=${p}&type=m3u_plus&output=ts`,
    username: u, password: p, channelCount: 2, downloadUrl: `/api/download/${id}`, notes: 'Generated with 2 matched channels'
  });
  checkPublished(published[0], 55);
  publishFails = true;
  assert.equal((await call('POST'))[0], 200, 'a failed publish does not fail the login');
});

test('update all: every login\'s playlist is rewritten in place and republished', async () => {
  assert.deepEqual(await call('POST', '/update-all'), [400, {
    error: 'No existing credentials to update. Create new credentials from the Credentials tab first.', updatedCount: 0 }]);
  const file = path.join(tmp, 'old.m3u');
  saved = [{ id: 1, username: 'a', password: 'b', m3u_file: file }, { id: 2, username: 'c', password: 'd', m3u_file: path.join(tmp, 'no/dir.m3u') }];
  assert.deepEqual(await call('POST', '/update-all'), [400, { error: 'No matched channels found. Please match channels in the Guide first.', matchCount: 0 }]);
  matched = CHANNELS;
  assert.deepEqual(await call('POST', '/update-all'), [200, { success: true, updatedCount: 1, channelCount: 2, message: 'Updated 1 credential(s) with 2 channels' }]);
  assert.equal(fs.readFileSync(file, 'utf8'), playlist('a', 'b'));
  assert.equal(published.length, 1);
  checkPublished(published[0], 1);
  assert.deepEqual(queries.at(-1).params.length <= 2 && queries.filter((q) => /^UPDATE credentials/.test(q.sql)).map((q) => q.params), [[1]]);

  saved = [saved[1]];
  const [status, body] = await call('POST', '/update-all');
  assert.deepEqual([status, body.success, body.updatedCount, body.errors.length], [400, false, 0, 1]);
  assert.match(body.error, /^No credentials were updated\. Errors: ENOENT/);
});

// Which placeholder names count as the live game, for both routes.
const LIVE = {
  'NHL | Boston vs Toronto': true, // both teams named
  'NHL Boston Bruins': true, // a sports channel naming one team
  'Boston Local': false, // one team, not a sports channel
  'NHL Boston Next Game': false, // a sports channel's placeholder
  'NHL Bruins Hockey': false, // the mascot alone is not a team
  'Toronto Boston Weather': true
};
for (const [name, p] of [['generate', ''], ['update all', '/update-all']]) {
  test(`${name}: LIVE goes on the right placeholders, only while the game is on`, async () => {
    const now = Date.now();
    events = [{ home_team: 'Toronto', away_team: 'Boston Bruins', event_start: new Date(now), event_end: new Date(now + 1000) }];
    matched = [...Object.keys(LIVE).map((n, i) => dummy(`c${i}`, n)), dummy('off', 'NHL Boston vs Toronto', { enable_live_prefix: false })];
    saved = [{ id: 1, username: 'a', password: 'b', m3u_file: path.join(tmp, 'live.m3u') }];
    assert.equal((await call('POST', p))[0], 200);
    const programs = published[0][3];
    const liveSlots = (id) => programs.filter((x) => x.iptv_channel_id === id && x.title.startsWith('ʟɪᴠᴇ ')).length;
    Object.entries(LIVE).forEach(([n, live], i) => {
      const slots = liveSlots(`c${i}`);
      assert.ok(live ? slots === 1 || slots === 2 : slots === 0, `${n}: ${slots} live slots`);
    });
    assert.equal(liveSlots('off'), 0);
    assert.equal(programs.length, 7 * 56);
  });
}
