/**
 * streams + main server as npm start runs them: the real streamServer.js in its own process,
 * reached over the network address like another computer does, with a stand-in main server
 * behind it that can be stopped. Runs on the test database (iptvguru_test).
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.POSTGRES_DB = require('./helpers/testDb');
require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const H = require('./helpers/streamHarness');
const pg = require('../services/postgresService');
const authService = require('../services/authService');
const { isStreamPath } = require('../config/server/streamPaths');

const USER = 990771, SOURCE = 990771;
const lan = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';
// Below the range that outgoing connections take theirs from: one of those could have it before the process does.
const freePort = async () => {
  const port = 20000 + Math.floor(Math.random() * 10000);
  const free = await new Promise((r) => { const s = net.createServer().on('error', () => r(false)).listen(port, () => s.close(() => r(true))); });
  return free ? port : freePort();
};

let provider, child, port, mainPort, main, base, token;
const seen = [];
const startMain = () => new Promise((resolve) => {
  main = http.createServer((req, res) => {
    req.setEncoding('utf8'); // a letter of two bytes can arrive in two pieces
    const entry = { method: req.method, url: req.url, headers: req.headers, body: '', closed: false };
    seen.push(entry);
    res.on('close', () => { entry.closed = true; });
    req.on('data', (d) => { entry.body += d; });
    if (req.url.startsWith('/api/events')) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: one\n\n'); return; }
    if (req.url.startsWith('/api/cut')) { res.writeHead(200, { 'content-length': 100 }); res.write('part'); setTimeout(() => res.destroy(), 50); return; }
    req.on('end', () => { res.writeHead(201, { 'content-type': 'application/json', 'set-cookie': ['a=1', 'b=2'], 'access-control-allow-origin': '*' }); res.end(JSON.stringify({ from: 'main', pid: process.pid })); });
  });
  main.listen(mainPort, '127.0.0.1', resolve);
});
const stopMain = () => new Promise((r) => { main.closeAllConnections(); main.close(r); });
const cleanDb = async () => {
  await pg.query('DELETE FROM iptv_channels WHERE source_id = $1', [SOURCE]);
  await pg.query('DELETE FROM iptv_sources WHERE id = $1', [SOURCE]);
  await pg.dropChannelsPartition(SOURCE);
  await pg.query('DELETE FROM user_sessions WHERE user_id = $1', [USER]);
  await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};

before(async () => {
  provider = await H.startProvider();
  [port, mainPort] = [await freePort(), await freePort()];
  await cleanDb();
  await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'split', 'split@x.invalid', 'x')`, [USER]);
  await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, username, password) VALUES ($1, $2, 'split', 'xtream', $3, 'u', 'p')`, [SOURCE, USER, provider.base]);
  await pg.ensureChannelsPartition(SOURCE);
  await pg.saveChannels([{ id: 'xtream_1', name: 'One', url: `${provider.base}/endless/one`, groupTitle: 'x', source_type: 'xtream' },
    { id: 'xtream_2', name: 'Two', url: `${provider.base}/endless/two`, groupTitle: 'x', source_type: 'xtream' }], SOURCE);
  token = authService.generateToken({ id: USER, username: 'split', email: 'split@x.invalid' });
  await pg.query(`INSERT INTO user_sessions (user_id, session_id, token, expires_at) VALUES ($1, 'split-session', $2, now() + interval '1 hour')`, [USER, token]);
  await startMain();
  child = spawn(process.execPath, ['streamServer.js'], {
    cwd: path.join(__dirname, '..'), stdio: 'ignore',
    env: { ...process.env, PORT: port, API_PORT: mainPort, LOG_NAME: 'test-streams', NODE_ENV: 'test', MAIN_SERVER_WAIT_MS: 1500, POSTGRES_MAX_CONNECTIONS: 5 },
  });
  base = `http://${lan}:${port}`;
  assert.ok(await H.until(() => fetch(`${base}/api/up`).then((r) => r.ok, () => false), 20000), 'streams process came up');
});
after(async () => {
  child?.kill('SIGKILL');
  provider?.close();
  if (main?.listening) await stopMain();
  await cleanDb();
  setTimeout(() => process.exit(process.exitCode || 0), 50).unref();
});

test('which requests are streams', () => {
  for (const p of ['/api/stream/s/c', '/stream/s/c', '/api/stream/resilient/s/c', '/api/stream/s/c/hls.m3u8', '/api/stream/s/c/segment1.ts',
    '/api/stream/hls/s/c/index.m3u8', '/api/stream/hls/status', '/api/stream/diagnostics', '/api/vod-stream/movie/1', '/api/vod-stream/capabilities',
    '/api/xtream/live/u/p/1.ts', '/live/u/p/1.ts', '/live/u/p/1', '/u/p/1', '/u/p/1.ts']) assert.equal(isStreamPath(p), true, p);
  for (const p of ['/api/stream/session-1', '/api/stream/xtream/s/live/1', '/api/stream-updates/s', '/api/stream-updates/s/x', '/api/xtream/get.php', '/api/xtream/player_api.php',
    '/api/xtream/xmltv.php', '/api/vod/movies', '/api/multiview', '/api/tv/sync', '/', '/streams/x/y', '/player_api.php', '/xmltv.php', '/get.php', '/api/vod/1', '/api/tv-lists/1', '/api/xtream/1']) assert.equal(isStreamPath(p), false, p);
});

test('every route of the streaming routers is served by the streams process, except the two that need the main server', () => {
  // Listed in a process of its own: the routers start clean-up timers that never end.
  const list = `const at = { '/api/stream/hls': './routes/streamHls', '/api/stream': './routes/stream', '/api/vod-stream': './routes/vodStream' };
    const paths = Object.entries(at).flatMap(([m, f]) => require(f).stack.filter((l) => l.route).map((l) => m + l.route.path));
    require('fs').writeSync(1, '\\nROUTES' + JSON.stringify(paths)); process.exit();`;
  const out = spawnSync(process.execPath, ['-e', list], { cwd: path.join(__dirname, '..') }).stdout.toString();
  const paths = JSON.parse(out.split('ROUTES')[1]);
  assert.ok(paths.length > 15);
  const elsewhere = paths.filter((p) => !isStreamPath(p.replace(/:\w+/g, 'v1')));
  assert.deepEqual(elsewhere, ['/api/stream/xtream/:sessionId/:type/:id', '/api/stream/:sessionId']);
});

test('another computer keeps watching while the main server is down and comes back', async () => {
  const res = await H.request(`${base}/api/stream/s/xtream_1?source_id=${SOURCE}&token=${token}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers['access-control-allow-origin'], '*');
  await stopMain();
  const at = res.received;
  await H.sleep(300);
  assert.ok(res.received > at, 'video kept coming with the main server down');
  // A second screen can even start one now.
  const second = await H.request(`${base}/api/stream/s2/xtream_2?source_id=${SOURCE}&token=${token}`);
  assert.equal(second.status, 200);
  second.hangUp();

  const waiting = fetch(`${base}/api/multiview`, { method: 'POST', body: '{"a":1}', headers: { 'content-type': 'application/json' } });
  await H.sleep(300);
  await startMain();
  const answered = await waiting;
  assert.equal(answered.status, 201, 'a request made during the restart waited for it');
  assert.deepEqual(seen.filter((s) => s.url === '/api/multiview').map((s) => s.body), ['{"a":1}'], 'and arrived once, complete');

  const now = res.received;
  await H.sleep(200);
  assert.ok(res.received > now);
  res.hangUp();
  assert.ok(await H.until(() => provider.open['/endless/one'] === 0, 3000), 'the provider connection is closed when the viewer leaves');
});

test('a main server that stays away gives an error a page can read, not a hang', async () => {
  await stopMain();
  const t0 = Date.now();
  const r = await fetch(`${base}/api/multiview`);
  assert.equal(r.status, 502);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.match((await r.json()).error, /restarting/);
  assert.ok(Date.now() - t0 < 5000);
  await startMain();
});

test('requests reach the main server as they were sent, with the caller\'s address', async () => {
  const body = JSON.stringify({ text: 'é'.repeat(200000) });
  const r = await fetch(`${base}/api/tv/sync?x=1&y=a%20b`, { method: 'POST', body, headers: { 'content-type': 'application/json', authorization: 'Bearer t' } });
  assert.equal(r.status, 201);
  assert.deepEqual(r.headers.getSetCookie(), ['a=1', 'b=2']);
  const got = seen.at(-1);
  assert.equal(got.url, '/api/tv/sync?x=1&y=a%20b');
  assert.equal(got.body, body);
  assert.equal(got.headers.host, `${lan}:${port}`, 'links built from the host still point at the public address');
  assert.equal(got.headers.authorization, 'Bearer t');
  assert.equal(got.headers['x-forwarded-for'], lan);
});

test('progress events arrive as they are sent, and the main server learns when the page leaves', async () => {
  const ctl = new AbortController();
  const r = await fetch(`${base}/api/events/s`, { signal: ctl.signal });
  const { value } = await r.body.getReader().read();
  assert.equal(Buffer.from(value).toString(), 'data: one\n\n');
  const entry = seen.at(-1);
  ctl.abort();
  assert.ok(await H.until(() => entry.closed, 2000));
});

test('an answer the main server cuts short is cut short for the browser too', async () => {
  const r = await fetch(`${base}/api/cut`);
  await assert.rejects(r.text());
});

test('a channel only the main server knows is asked of it', async () => {
  const r = await fetch(`${base}/api/stream/s-unsaved/ch_9?source_id=1&token=${token}`);
  assert.equal((await r.json()).from, 'main');
  // By then this process has set headers of its own; adding main's to them once ended it, and every stream with it.
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.equal(r.headers.getSetCookie().length, 2);
  assert.equal((await fetch(`${base}/api/stream/hls/status?token=${token}`)).status, 200, 'still there');
});

test('what plays is told to the main server only', async () => {
  const res = await H.request(`${base}/api/stream/s/xtream_1?source_id=${SOURCE}&token=${token}`);
  assert.equal(res.status, 200);
  assert.equal((await fetch(`${base}/api/stream/hls/status?token=${token}`)).status, 200); // a finished request, to be counted
  const inside = `http://127.0.0.1:${port}/internal/metrics`;
  const got = await (await fetch(inside, { headers: { 'x-internal': '1' } })).json();
  assert.equal(got.streams.length, 1);
  assert.equal(got.streams[0].channel, 'One');
  assert.equal((await fetch(inside)).status, 404, 'a web page cannot ask');
  if (lan !== '127.0.0.1') assert.equal((await fetch(`${base}/internal/metrics`, { headers: { 'x-internal': '1' } })).status, 404, 'nor the network');

  const metrics = require('../services/metricsService');
  metrics.recordsSystem = false;
  metrics.streamsUrl = `http://127.0.0.1:${port}`;
  // A stream's bytes are counted once a second, so the first look can come too early.
  assert.ok(await H.until(async () => { await metrics.syncStreams(); const s = metrics.getSnapshot(); return s.bandwidth.total.sent > 0 && s.requests.total > 0; }), 'the video and the requests are counted');
  const snap = metrics.getSnapshot();
  assert.equal(snap.streams.active, 1);
  const requests = snap.requests.total;
  assert.ok(requests > 0, 'the requests answered there count too');
  await metrics.resetStreams();
  metrics.reset();
  await metrics.syncStreams();
  assert.ok(metrics.getSnapshot().requests.total < requests, 'a reset does not come back with the next look');
  res.hangUp();
});
