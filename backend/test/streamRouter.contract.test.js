/**
 * What the live stream router (routes/stream.js, mounted at /api/stream and
 * /stream) does, driven over real HTTP against a fake provider and a fake
 * ffmpeg. Written against the single-file version before it was split up.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.JWT_SECRET = 'stream-contract-secret';
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const H = require('./helpers/streamHarness');
const { until, alive, request, rawJson, FINITE } = H;

const ffmpeg = H.installFakeFfmpeg();
const metrics = H.stub('services/metricsService', H.fakeMetrics());

// Channel lookups. rows: channel id -> database row; the query's params are kept.
const rows = {};
const lookups = [];
H.stub('services/iptvDatabase', {
  connect: async () => ({
    get: (sql, params, cb) => { lookups.push({ sql, params }); setImmediate(() => cb(null, rows[params[0]])); }
  }),
  getChannelsForSession: async (sessionId, opts) => ({ channels: rows[`session:${sessionId}`] || [], opts })
});
H.stub('services/channelAccount', { findAccount: async ({ channelId }) => (rows[channelId] ? 44 : null), findAccountLoosely: async ({ sessionId }) => (rows[`session:${sessionId}`] ? 44 : null) });
// Two signed-in people; a token counts only while it has a session row.
const users = { 7: { id: 7, username: 'ann' }, 8: { id: 8, username: 'ben' } };
const signedIn = new Set();
H.stub('services/userService', {
  findSessionByToken: async (t) => (signedIn.has(t) ? { token: t } : null),
  findUserById: async (id) => users[id] || null
});
const { generateToken } = require('../services/authService');
const tokenFor = (id) => { const t = generateToken(users[id]); signedIn.add(t); return t; };

const router = require('../routes/stream');
const storage = require('../utils/storageUtils');

let provider; let server; let base; let n = 0;
const ann = tokenFor(7); const ben = tokenFor(8);
/** A channel no other test uses, so the per-channel throttle never carries over. */
const channel = (streamPath, extra = {}) => {
  const id = `xtream_${++n}`;
  rows[id] = { id, name: `Channel ${n}`, url: streamPath && provider.base + streamPath, group_title: 'News', source_type: 'xtream', source_username: `acct${n}`, ...extra };
  return id;
};
const live = (id, q = '') => `${base}/api/stream/sess/${id}?source_id=3&token=${ann}${q}`;
const resilient = (id, q = '') => `${base}/api/stream/resilient/sess/${id}?source_id=3&token=${ann}${q}`;
const diagnostics = async (mount = '/api/stream') => (await request(`${base}${mount}/diagnostics?token=${ann}`)).json();

const realNow = Date.now;
afterEach(() => { Date.now = realNow; });
const later = (ms) => { Date.now = () => realNow() + ms; };

before(async () => {
  provider = await H.startProvider();
  const app = express();
  // Same two mounts as config/server/routes.js.
  app.use('/api/stream', router);
  app.use('/stream', router);
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.PORT = String(server.address().port); // the cast route calls back into this server
});
after(() => {
  ffmpeg.killAll(); ffmpeg.remove(); provider.close(); server.closeAllConnections(); server.close();
  setTimeout(() => process.exit(process.exitCode || 0), 100).unref();
});

test('routes, their order and their sign-in step', () => {
  assert.deepStrictEqual(H.routesOf(router), [
    'GET /resilient/status [authMiddleware,requireAuth]',
    'GET /:sessionId/:channelId [authMiddleware]',
    'GET /xtream/:sessionId/:type/:id',
    'GET /resilient/:sessionId/:channelId [authMiddleware]',
    'GET /diagnostics [authMiddleware,requireAuth]',
    'GET /:sessionId [sseHeaders]',
    'GET /:sessionId/:channelId/hls.m3u8 [authMiddleware]',
    'GET /:sessionId/:channelId/:segment [authMiddleware]'
  ]);
});

test('both mounts are the same router object', () => {
  assert.strictEqual(require('../routes/stream'), router);
});

test('overlapping paths: which handler answers', async () => {
  // Two segments go to the live route, except the resilient streams' status.
  lookups.length = 0;
  const status = await request(`${base}/api/stream/resilient/status?token=${ann}`);
  assert.equal(status.status, 200);
  assert.deepEqual(Object.keys(await status.json()), ['activeStreams', 'streams', 'config']);
  assert.equal(lookups.length, 0);

  // /diagnostics is not a session's event stream.
  const diag = await request(`${base}/api/stream/diagnostics?token=${ann}`);
  assert.match(diag.headers['content-type'], /application\/json/);
  assert.deepEqual(Object.keys(await diag.json()), ['timestamp', 'throttling', 'circuitBreaker', 'activeStreams', 'resilientStreams']);

  // Three segments: /resilient/... wins over the cast playlist and segments.
  const r = await request(`${base}/api/stream/resilient/sess/hls.m3u8`);
  assert.deepEqual([r.status, await r.json()], [404, { error: 'Channel not found' }]);
  const seg = await request(`${base}/api/stream/sess/nothing/segment000.ts`);
  assert.deepEqual([seg.status, await seg.text()], [404, 'HLS session not found']);

  const x = await request(`${base}/api/stream/xtream/nosuch/live/5`);
  assert.deepEqual([x.status, await x.json()], [404, { error: 'Session not found or no Xtream credentials' }]);
  assert.equal((await request(`${base}/api/stream/a/b/c/d`)).status, 404);
});

test('live: every byte, with the streaming headers', async () => {
  const id = channel('/finite/a');
  const res = await request(live(id));
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'video/mp2t');
  assert.equal(res.headers['transfer-encoding'], 'chunked');
  assert.equal(res.headers['cache-control'], 'no-cache, no-store, must-revalidate');
  assert.equal(res.headers['access-control-allow-origin'], '*');
  assert.equal(res.headers['x-stream-mode'], undefined);
  assert.ok((await res.body).equals(FINITE));
  assert.equal(res.ended, true);
  assert.match(provider.seen('/finite/a')[0].headers['user-agent'], /Chrome\/96/);
  const started = metrics.starts.find((s) => s.channelId === id);
  assert.deepEqual({ ...started, key: started.key.replace(/\d+$/, 'T'), ip: typeof started.ip }, {
    key: `sess_${id}_T`, channel: rows[id].name, channelId: id, source: 'News', sourceId: 3, user: 'ann', userId: 7, ip: 'string', type: 'stream'
  });
  assert.ok(await until(() => metrics.ends.includes(started.key)));
});

test('live: format, HEAD, redirect and the /stream mount', async () => {
  const mp4 = await request(live(channel('/finite/mp4'), '&format=mp4'));
  assert.equal(mp4.headers['content-type'], 'video/mp4');
  await mp4.body;

  const head = await request(live(channel('/finite/head')), { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(provider.seen('/finite/head').length, 0, 'HEAD opens no provider connection');

  const redirect = await request(live(channel('/finite/redirect'), '&redirect=true'));
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.location, `${provider.base}/finite/redirect`);
  assert.equal(provider.seen('/finite/redirect').length, 0);

  const id = channel('/finite/other-mount');
  const other = await request(`${base}/stream/sess/${id}?source_id=3`);
  assert.ok((await other.body).equals(FINITE));
});

test('live: what a failed lookup or a refusing provider answers', async () => {
  const none = await request(live(channel(null)));
  assert.deepEqual([none.status, await none.json()], [400, { error: 'No stream URL for this channel' }]);

  rows['session:listed'] = [{ id: 'channel_42', name: 'By prefix', url: `${provider.base}/finite/prefix`, group: { title: 'G' } }];
  const missing = await request(`${base}/api/stream/listed/zzz`);
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'Channel not found');
  const prefixed = await request(`${base}/api/stream/listed/42`);
  assert.ok((await prefixed.body).equals(FINITE), 'finds channel_42 when asked for 42');

  const refused = await rawJson(live(channel('/status/458/x')));
  assert.equal(refused.status, 502);
  assert.equal(refused.headers['content-type'], 'video/mp2t; charset=utf-8');
  assert.equal(refused.headers['access-control-allow-origin'], '*');
  assert.equal(refused.headers['transfer-encoding'], undefined, 'an error a strict client can read');
  assert.deepEqual([refused.body.error, refused.body.status], ['Failed to fetch stream from source', 458]);

  const id = channel('/x'); rows[id].url = 'http://127.0.0.1:1/x';
  const down = await rawJson(live(id));
  assert.equal(down.status, 502);
  assert.equal(down.body.error, 'Stream source connection was refused');
});

test('?token= signs the player in; a bad or missing token still gets a lookup without a user', async () => {
  const userIn = async (url, headers) => {
    lookups.length = 0;
    await (await request(url, { method: 'HEAD', headers })).body;
    assert.equal(lookups[0].params[2], 'sess');
    return lookups[0].params[3];
  };
  const at = (q) => `${base}/api/stream/sess/${channel('/finite/t')}?source_id=3${q}`;
  assert.equal(await userIn(at(`&token=${ann}`)), 7);
  assert.equal(await userIn(at(''), { authorization: `Bearer ${ben}` }), 8);
  assert.equal(await userIn(at(`&token=${ann}`), { authorization: `Bearer ${ben}` }), 8, 'the header wins');
  assert.equal(await userIn(at('&token=junk')), undefined);
  assert.equal(await userIn(at('')), undefined);
  assert.equal(await userIn(`${base}/api/stream/resilient/sess/${channel(null)}?source_id=3&token=${ann}`), 7);
});

test('live: closing the player closes the provider connection', async () => {
  const id = channel('/endless/live');
  const res = await request(live(id));
  assert.ok(await until(() => res.received > 1880));
  assert.equal(provider.open['/endless/live'], 1);
  assert.ok((await diagnostics()).activeStreams.streams.some((s) => s.key === `7_${id}`));
  res.hangUp();
  assert.ok(await until(() => provider.open['/endless/live'] === 0, 2000));
  assert.ok(!(await diagnostics()).activeStreams.streams.some((s) => s.key === `7_${id}`));
});

test('live: leaving while the provider is still answering closes its connection too', async () => {
  const id = channel('/slow/live');
  const leaving = new AbortController();
  const gone = fetch(live(id), { signal: leaving.signal }).catch(() => 'left');
  assert.ok(await until(() => provider.open['/slow/live'] === 1));
  leaving.abort();
  assert.equal(await gone, 'left');
  assert.ok(await until(() => provider.open['/slow/live'] === 0, 2000), 'or it keeps the only stream slot of the account');
});

test('live: without an account the channel is still looked up by itself, not among all of them', async () => {
  const id = channel('/finite/noaccount');
  const res = await request(`${base}/api/stream/sess/${id}?token=${ann}`);
  assert.equal(res.status, 200);
  assert.deepEqual(lookups.at(-1).params, [id, 44, 'sess', 7]);
});

test('live: the same person opening a channel again ends their first connection, nobody else\'s', async () => {
  const id = channel('/endless/again');
  const first = await request(live(id));
  const other = await request(`${base}/stream/sess/${id}?source_id=3&token=${ben}`);
  assert.ok(await until(() => first.received && other.received));
  assert.equal(provider.open['/endless/again'], 2);
  const second = await request(live(id));
  assert.ok(await until(() => second.received));
  assert.ok(await until(() => provider.open['/endless/again'] === 2, 2000));
  const before = [first.received, other.received, second.received];
  await H.sleep(300);
  assert.equal(first.received, before[0], 'the first copy stops');
  assert.ok(other.received > before[1] && second.received > before[2], 'the others keep playing');
  first.hangUp();
  await H.sleep(150);
  const tracked = (await diagnostics()).activeStreams.streams.map((s) => s.key);
  assert.ok(tracked.includes(`7_${id}`), 'the end of the first does not make us forget the second');
  other.hangUp(); second.hangUp();
  assert.ok(await until(() => provider.open['/endless/again'] === 0, 2000));
});

test('throttle: the third request in 3 s is refused, across routes and mounts, then cools down', async () => {
  const id = channel('/finite/throttle');
  await (await request(live(id))).body;
  await (await request(`${base}/stream/sess/${id}?source_id=3&token=${ann}`)).body;
  const third = await request(resilient(id));
  assert.equal(third.status, 429);
  assert.deepEqual(await third.json(), { error: 'Too many requests', details: 'Too many requests (3 in 1s)', retryAfter: 5 });
  const fourth = await request(live(id));
  assert.equal(fourth.status, 429);
  assert.deepEqual(await fourth.json(), { error: 'Too many requests', details: 'Cooldown active (5s remaining)', retryAfter: 5 });
  assert.equal((await request(`${base}/api/stream/sess/${id}?source_id=3&token=${ben}`, { method: 'HEAD' })).status, 200, 'per person');
  const entry = (await diagnostics('/stream')).throttling.channels.find((c) => c.key === `7_${id}`);
  assert.deepEqual([entry.requestCount, entry.inCooldown], [3, true]);
  later(5100);
  assert.equal((await request(live(id), { method: 'HEAD' })).status, 200, 'open again after the cooldown');
});

test('circuit breaker: three failures close one account, not its host, and one success resets it', async () => {
  const bad = { source_username: 'flaky' };
  for (let i = 0; i < 3; i += 1) assert.equal((await rawJson(live(channel('/status/500/c', bad)))).status, 502);
  const blocked = await request(live(channel('/finite/c', bad)));
  assert.equal(blocked.status, 503);
  assert.deepEqual(await blocked.json(), {
    error: 'Source temporarily unavailable', details: `Circuit open for ${provider.host}:flaky (30s until retry)`, retryAfter: 30
  });
  const viaResilient = await request(resilient(channel('/finite/c', bad)));
  assert.equal(viaResilient.status, 503);
  assert.equal(viaResilient.headers['x-stream-mode'], undefined);
  assert.equal((await request(live(channel('/finite/c', { source_username: 'fine' })))).status, 200);
  const of = async () => (await diagnostics()).circuitBreaker.sources.find((s) => s.key === `${provider.host}:flaky`);
  const open = await of();
  assert.deepEqual([open.host, open.username, open.failures, open.circuitOpen, open.halfOpen], [provider.host, 'flaky', 3, true, false]);

  later(30100);
  assert.equal((await rawJson(live(channel('/status/500/c', bad)))).status, 502, 'half-open lets one through');
  assert.equal((await request(live(channel('/finite/c', bad)))).status, 503, 'and its failure closes it again');
  later(60300);
  const ok = await request(live(channel('/finite/c', bad)));
  assert.equal(ok.status, 200);
  await ok.body;
  const reset = await of();
  assert.deepEqual([reset.failures, reset.circuitOpen, reset.halfOpen], [0, false, false]);
});

test('diagnostics: the limits it reports', async () => {
  const d = await diagnostics();
  assert.deepEqual(d.throttling.config, { windowMs: 3000, maxRequestsPerWindow: 2, cooldownMs: 5000 });
  assert.deepEqual(d.circuitBreaker.config, { failureThreshold: 3, resetTimeout: 30000, halfOpenRequests: 1 });
  assert.deepEqual(d.resilientStreams.config, {
    maxRetries: 3, initialRetryDelay: 1000, maxRetryDelay: 4000, backoffMultiplier: 1.5, connectionTimeout: 10000,
    healthCheckInterval: 15000, staleDataThreshold: 20000, maxStreamDuration: 14400000
  });
});

test('resilient: ffmpeg\'s bytes and arguments, and closing the player stops ffmpeg and the provider', async () => {
  const id = channel('/endless/resilient');
  const res = await request(resilient(id));
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'video/mp2t');
  assert.equal(res.headers['transfer-encoding'], 'chunked');
  assert.equal(res.headers['cache-control'], 'no-cache, no-store, must-revalidate');
  assert.equal(res.headers['access-control-allow-origin'], '*');
  assert.equal(res.headers['x-stream-mode'], 'resilient');
  const counted = metrics.bytes;
  assert.ok(await until(() => res.received > 3000));
  assert.ok(await until(() => metrics.bytes - counted > 3000), 'what is sent is counted');
  const run = ffmpeg.runs().find((r) => r.args.includes(rows[id].url));
  const { liveInputArgs } = require('../services/liveInputArgs');
  assert.deepEqual(run.args, [
    '-hide_banner', '-loglevel', 'warning', '-user_agent',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/96.0.4664.110 Safari/537.36',
    '-reconnect', '1', '-reconnect_at_eof', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1',
    '-reconnect_on_http_error', '4xx,5xx', '-reconnect_delay_max', '8', '-reconnect_max_retries', '4', '-rw_timeout', '8000000',
    ...liveInputArgs(), '-i', rows[id].url, '-c', 'copy', '-copyts', '-muxdelay', '0', '-f', 'mpegts', 'pipe:1'
  ]);
  const listed = (await diagnostics('/stream')).resilientStreams.streams;
  assert.equal(listed.length, 1);
  assert.match(listed[0].key, new RegExp(`^resilient_sess_${id}_\\d+$`));
  assert.ok(alive(run.pid));
  res.hangUp();
  assert.ok(await until(() => !alive(run.pid), 2000), 'ffmpeg is gone');
  assert.ok(await until(() => provider.open['/endless/resilient'] === 0, 2000));
  assert.equal((await diagnostics()).resilientStreams.count, 0);
  assert.ok(metrics.ends.includes(listed[0].key));
  assert.equal(metrics.starts.find((s) => s.key === listed[0].key).type, 'ffmpeg');
});

test('resilient: a provider that ends is passed on whole; one that refuses ends at once and counts as a failure', async () => {
  const whole = await request(resilient(channel('/finite/r')));
  assert.ok((await whole.body).equals(FINITE));

  const id = channel('/status/404/r', { source_username: 'gone' });
  const t = realNow();
  // Nothing was sent yet, so the player sees an empty 200.
  const res = await request(resilient(id));
  assert.equal((await res.body).length, 0);
  assert.equal(res.status, 200);
  assert.ok(realNow() - t < 3000);
  const run = ffmpeg.runs().find((r) => r.args.includes(rows[id].url));
  assert.ok(await until(() => !alive(run.pid), 2000));
  assert.equal((await diagnostics()).circuitBreaker.sources.find((s) => s.key === `${provider.host}:gone`).failures, 1);
});

test('Stalker: a fresh link per play, the portal\'s missing stream id put back, and the box headers', async () => {
  const cmd = encodeURIComponent('ffmpeg http://localhost/play/live.php?mac=x&stream=77&extension=ts');
  const portal = `/portal.php?type=itv&action=create_link&cmd=${cmd}`;
  provider.portalCmd = 'ffmpeg http://localhost/finite/stalker?mac=x&stream=&play_token=abc';
  const box = { source_type: 'stalker', source_mac: '00:1A:79:AA:BB:CC' };

  const red = await request(live(channel(portal, box), '&redirect=true'));
  assert.equal(red.headers.location, `${provider.base}/finite/stalker?mac=x&stream=77&play_token=abc`);
  const ask = provider.seen('/portal.php').at(-1).headers;
  assert.equal(ask.cookie, 'mac=00:1A:79:AA:BB:CC; stb_lang=en; timezone=America/New_York');
  assert.equal(ask['x-user-agent'], 'Model: MAG250; Link: WiFi');
  assert.match(ask['user-agent'], /MAG200/);

  const asked = provider.seen('/portal.php').length;
  await request(live(channel(portal, box)), { method: 'HEAD' });
  assert.equal(provider.seen('/portal.php').length, asked, 'HEAD spends no link');

  const res = await request(resilient(channel(portal, box)));
  assert.ok((await res.body).equals(FINITE));
  const args = ffmpeg.runs().at(-1).args;
  assert.equal(args[args.indexOf('-i') + 1], `${provider.base}/finite/stalker?mac=x&stream=77&play_token=abc`);
  assert.match(args[args.indexOf('-user_agent') + 1], /MAG200/);
  assert.equal(args[args.indexOf('-headers') + 1],
    'X-User-Agent: Model: MAG250; Link: WiFi\r\nCookie: mac=00:1A:79:AA:BB:CC; stb_lang=en; timezone=America/New_York\r\n');

  // Portal down: the stored link is used as it is.
  provider.portalStatus = 500;
  const id = channel(portal, box);
  assert.equal((await request(live(id, '&redirect=true'))).headers.location, rows[id].url);
  provider.portalStatus = 200;
});

test('/xtream/:sessionId/...: no sign-in, the session\'s own login, bytes through and hang-up', async () => {
  storage.createSession('xs', { xtreamUsername: 'u', xtreamPassword: 'p', xtreamServer: `${provider.base}/finite` });
  const res = await request(`${base}/api/stream/xtream/xs/live/5`);
  assert.deepEqual([res.status, res.headers['content-type'], res.headers['cache-control'], res.headers['access-control-allow-origin']],
    [200, 'video/mp2t', 'no-cache, no-store, must-revalidate', '*']);
  assert.ok((await res.body).equals(FINITE));
  assert.equal(provider.seen('/finite/live/u/p/5.ts').length, 1);
  const red = await request(`${base}/stream/xtream/xs/live/6?redirect=true&format=m3u8`);
  assert.deepEqual([red.status, red.headers.location], [302, `${provider.base}/finite/live/u/p/6.m3u8`]);

  storage.createSession('xe', { xtreamUsername: 'u', xtreamPassword: 'p', xtreamServer: `${provider.base}/endless` });
  const open = await request(`${base}/api/stream/xtream/xe/live/7`);
  assert.ok(await until(() => open.received));
  open.hangUp();
  assert.ok(await until(() => metrics.ends.some((k) => k.startsWith('xtream_xe_7_')), 2000), 'the hang-up is noticed');
  assert.ok(await until(() => provider.open['/endless/live/u/p/7.ts'] === 0, 2000), 'the provider connection closes with the player');

  storage.createSession('xb', { xtreamUsername: 'u', xtreamPassword: 'p', xtreamServer: `${provider.base}/status/403` });
  const bad = await rawJson(`${base}/api/stream/xtream/xb/live/8`);
  assert.equal(bad.status, 502);
  assert.equal(bad.body.error, 'Failed to fetch stream from Xtream source');
});

test('/:sessionId is an event stream on the shared client list', async () => {
  const res = await request(`${base}/stream/events-1`);
  assert.equal(res.status, 200);
  assert.deepEqual([res.headers['content-type'], res.headers['cache-control'], res.headers['x-accel-buffering']], ['text/event-stream', 'no-cache', 'no']);
  assert.ok(await until(() => res.received));
  require('../utils/sseUtils').broadcastSSEUpdate({ type: 'later' }, 'events-1');
  await H.sleep(100);
  res.hangUp();
  const lines = (await res.text()).split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)));
  assert.ok(lines.some((l) => l.message === 'SSE connection established' && l.sessionId === 'events-1'));
  assert.ok(lines.some((l) => l.type === 'later'));
});

test('cast: one ffmpeg per channel, its playlist and segments with their headers', async () => {
  const id = channel('/endless/cast');
  const sess = `cast${process.pid}`;
  const dir = path.join(os.tmpdir(), 'hls', `${sess}_${id}`);
  const list = await request(`${base}/api/stream/${sess}/${id}/hls.m3u8?source_id=3&token=${ann}`);
  assert.equal(list.status, 200);
  assert.equal(list.headers['content-type'], 'application/vnd.apple.mpegurl');
  assert.equal(list.headers['access-control-allow-origin'], '*');
  assert.match(await list.text(), /segment000\.ts/);
  const run = ffmpeg.runs().at(-1);
  assert.deepEqual(run.args, ['-i', rows[id].url, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-f', 'hls', '-hls_time', '4',
    '-hls_list_size', '10', '-hls_flags', 'delete_segments+append_list', '-start_number', '0', path.join(dir, 'playlist.m3u8')]);

  // The other mount serves the same session.
  const seg = await request(`${base}/stream/${sess}/${id}/segment000.ts`);
  assert.deepEqual([seg.status, seg.headers['content-type'], seg.headers['access-control-allow-origin'], await seg.text()], [200, 'video/mp2t', '*', 'SEGMENT']);
  const none = await request(`${base}/api/stream/${sess}/${id}/segment999.ts`);
  assert.deepEqual([none.status, await none.text()], [404, 'Segment not found']);
  // Nothing outside the cast folder, whatever the name says.
  fs.writeFileSync(path.join(os.tmpdir(), 'hls', 'outside.ts'), 'SECRET');
  for (const name of ['..%2Foutside.ts', '..%2F..%2F..%2Fetc%2Fhosts', 'playlist.m3u8']) {
    const out = await request(`${base}/api/stream/${sess}/${id}/${name}`);
    assert.deepEqual([out.status, await out.text()], [404, 'Segment not found'], name);
  }
  fs.unlinkSync(path.join(os.tmpdir(), 'hls', 'outside.ts'));
  const runs = ffmpeg.runs().length;
  assert.equal((await request(`${base}/stream/${sess}/${id}/hls.m3u8`)).status, 200);
  assert.equal(ffmpeg.runs().length, runs, 'the second viewer starts no second ffmpeg');

  // ffmpeg dying takes the session and its files with it.
  process.kill(run.pid, 'SIGKILL');
  assert.ok(await until(() => !fs.existsSync(dir), 2000));
  assert.equal((await request(`${base}/api/stream/${sess}/${id}/segment000.ts`)).status, 404);
});
