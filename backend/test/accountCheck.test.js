/**
 * Bulk add's "Check accounts": a read-only look at each pasted account.
 * Runs against fake Xtream panels on localhost; no database.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
// Read when the service loads. Short enough for a quick run, long enough to measure.
const GAP_MS = 150;
process.env.ACCOUNT_CHECK_HOST_GAP_MS = String(GAP_MS);
process.env.ACCOUNT_CHECK_HOST_REFUSALS = '3';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { Readable } = require('node:stream');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const streamTest = require('../services/streamTest');
const { checkAccount, _test } = require('../services/accountCheckService');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const servers = [];
let base; // the panel most tests use
let baseB; // a second panel, for "other hosts run alongside"
let baseC; // a panel that refuses everything (cooldown)
let refusedHits = 0;
// Every request the panels saw: which host, what, when it started and ended.
const requests = [];
const listRequests = [];
// Every stream request: what was asked for, how much was sent, when it was closed.
const streamRequests = [];
const PLAYER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/96.0.4664.110 Safari/537.36';

// A real one-second MPEG-TS clip, so ffprobe (the IPTV page's test) finds video.
let CLIP;
function sendClip(res, rec) {
  res.writeHead(200, { 'Content-Type': 'video/mp2t' });
  rec.sent = CLIP.length;
  res.end(CLIP);
}

function serveStream(req, res, url) {
  const rec = { path: url.pathname, query: url.searchParams, ua: req.headers['user-agent'], cookie: req.headers.cookie || '', sent: 0, closedAt: null };
  streamRequests.push(rec);
  res.on('close', () => { rec.closedAt = Date.now(); });
  if (url.pathname === '/play/live.php') {
    // Stalker: only a link with the channel's stream id and the fresh token plays.
    if (url.searchParams.get('stream') !== '2002' || url.searchParams.get('play_token') !== 'tok123') { res.writeHead(404); return res.end(); }
    return sendClip(res, rec);
  }
  const user = url.pathname.split('/')[2];
  if (user === 'novideo') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<html><body>Access denied</body></html>'); }
  if (user === 'denied') { res.writeHead(403); return res.end('Forbidden'); }
  if (user === 'blocked') { res.writeHead(456, 'Unknown'); return res.end(); } // zzportal, 2026-11-03
  return sendClip(res, rec);
}

async function panel(req, res) {
  const url = new URL(req.url, 'http://x');
  const isStream = /^\/live\/[^/]+\/[^/]+\/\d+\.ts$/.test(url.pathname) || url.pathname === '/play/live.php';
  // Only provider calls count: other local apps probe new localhost ports.
  if (!isStream && !/\/(player_api|portal)\.php$/.test(url.pathname)) { res.writeHead(404); return res.end(); }
  const rec = {
    host: req.headers.host, path: url.pathname, action: url.searchParams.get('action'), category: url.searchParams.get('category_id'), start: Date.now(), end: null,
  };
  requests.push(rec);
  res.on('close', () => { rec.end = Date.now(); });
  if (isStream) return serveStream(req, res, url);
  const user = url.searchParams.get('username');
  await sleep(50);
  if (url.pathname.endsWith('/portal.php')) {
    // Fake Stalker portal. MAC ...:01 is a working box; ...:02 logs in but
    // then answers everything with an empty body, as dead MACs do.
    const dead = /mac=00:1A:79:00:00:02/.test(req.headers.cookie || '');
    const action = url.searchParams.get('action');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (action === 'handshake') return res.end(JSON.stringify({ js: { token: 'tok' } }));
    if (dead) return res.end('');
    if (action === 'get_profile') return res.end(JSON.stringify({ js: { id: 1 } }));
    if (action === 'get_main_info') return res.end(JSON.stringify({ js: { end_date: '2027-03-01 00:00:00', account_status: 'Active' } }));
    if (action === 'get_ordered_list') {
      return res.end(JSON.stringify({ js: { total_items: '6855', data: [
        { id: '1', name: '##### USA #####', cmd: 'ffmpeg http://localhost/ch/1_' },
        { id: '2', name: 'US: CNN HD', cmd: 'ffmpeg http://localhost/play/live.php?mac=00:1A:79:00:00:01&stream=2002&extension=ts' },
        { id: '3', name: 'Local 3', cmd: 'ffmpeg http://localhost/ch/3_' },
      ] } }));
    }
    if (action === 'create_link') {
      // The link's stream= is empty; the page's test puts the channel's own id back.
      return res.end(JSON.stringify({ js: { cmd: `ffmpeg http://${req.headers.host}/play/live.php?mac=00:1A:79:00:00:01&stream=&extension=ts&play_token=tok123` } }));
    }
    return res.end('{}');
  }
  const action = url.searchParams.get('action');
  if (action === 'get_live_categories') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify([
      { category_id: '1', category_name: 'UK | SPORTS' },
      { category_id: '7', category_name: '##### USA #####' },
      { category_id: '9', category_name: 'USA | NEWS HD' },
      { category_id: '12', category_name: 'XXX ADULT HD' },
    ]));
  }
  if (action === 'get_live_streams' && url.searchParams.get('category_id')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const lists = { 9: [{ num: 1, name: 'US: Weather', stream_id: 502 }, { num: 2, name: 'US: CNN HD', stream_id: 501 }] };
    return res.end(JSON.stringify(lists[url.searchParams.get('category_id')] || []));
  }
  if (action === 'get_live_streams' && user === 'mixed') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(MIXED));
  }
  if (action === 'get_live_streams') {
    listRequests.push(user);
    // 2,500 streams written in small pieces so "stream_id" keys split across chunks.
    const body = JSON.stringify(Array.from({ length: 2500 }, (_, i) => ({ num: i, name: `Ch ${i}`, stream_id: i, tv_archive: 0 })));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    for (let i = 0; i < body.length; i += 7) res.write(body.slice(i, i + 7));
    return res.end();
  }
  const active = (cons, max) => ({ auth: 1, status: 'Active', exp_date: '1830000000', is_trial: '0', active_cons: String(cons), max_connections: String(max) });
  const users = {
    good: active(1, 3),
    expired: { auth: 1, status: 'Expired', exp_date: '1700000000', is_trial: '0', active_cons: '0', max_connections: '1' },
    forever: { auth: 1, status: 'Active', exp_date: null, is_trial: '1', active_cons: '0', max_connections: '2' },
    full: active(2, 2),
    novideo: active(0, 1),
    denied: active(0, 1),
    blocked: active(0, 1),
    mixed: active(0, 1),
  };
  res.writeHead(200, { 'Content-Type': 'application/json' });
  return res.end(JSON.stringify(users[user] ? { user_info: users[user] } : { user_info: { auth: 0 } }));
}

// A panel that has started refusing this connection, the way suprem3.top:83 did.
// Users named ok* still get an answer (for "only refusals in a row count").
function refusing(req, res) {
  const url = new URL(req.url, 'http://x');
  if (!/\/player_api\.php$/.test(url.pathname)) { res.writeHead(404); return res.end(); }
  refusedHits += 1;
  if (/^ok/.test(url.searchParams.get('username'))) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ user_info: { auth: 1, status: 'Active', active_cons: '0', max_connections: '1' } }));
  }
  res.writeHead(502, { 'Content-Type': 'text/html' });
  return res.end('<html><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>');
}

// get_live_categories above: 1 UK | SPORTS, 7 ##### USA #####, 9 USA | NEWS HD, 12 XXX ADULT HD.
const MIXED = [
  { name: 'UK: Sky Sports 1', stream_id: 11, category_id: '1' },
  { name: 'UK: BBC One', stream_id: 12, category_id: '1' },
  { name: 'US: CNN HD', stream_id: 21, category_id: '9' },
  { name: 'US: Fox News HD', stream_id: 22, category_id: '9' },
  { name: 'Lakers vs Celtics', stream_id: 23, category_id: '9' },
  { name: 'XXX Channel', stream_id: 31, category_id: '12' },
  { name: 'Local 1', stream_id: 41, category_id: '' },
  { name: 'Local 2', stream_id: 42, category_id: '' },
];

const listen = async (handler) => {
  const s = http.createServer(handler);
  servers.push(s);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${s.address().port}`;
};

let baseD; // refuses too, with answers in between
before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acct-check-'));
  const clipPath = path.join(dir, 'clip.ts');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=10', '-t', '1', '-c:v', 'mpeg2video', '-f', 'mpegts', clipPath]);
  CLIP = fs.readFileSync(clipPath);
  fs.rmSync(dir, { recursive: true, force: true });
  base = await listen(panel);
  baseB = await listen(panel);
  baseC = await listen(refusing);
  baseD = await listen(refusing);
});
// A probe that leaves its stream open would otherwise keep a server (and the run) alive.
after(() => servers.forEach((s) => { s.closeAllConnections(); s.close(); }));

const xtream = (username, server = base) => ({ type: 'xtream', server, username, password: 'p' });
const testStream = (entry, id = '1280', name = `Ch ${id}`) => checkAccount({ ...entry, streamPick: { id, name } }, undefined, { part: 'stream' });
const streamsOf = (user) => streamRequests.filter((s) => s.path.startsWith(`/live/${user}/`));
const hostOf = (u) => new URL(u).host;

test('an active Xtream account answers at once, with its channel count as a separate call', async () => {
  listRequests.length = 0;
  const acct = xtream('good');
  const r = await checkAccount(acct);
  assert.deepStrictEqual(r, {
    ok: true, status: 'Active', expDate: 1830000000, isTrial: false,
    activeConnections: 1, maxConnections: 3, channels: null, channelsPending: true,
  });
  assert.deepStrictEqual(listRequests, [], 'the account lookup does not download the channel list');
  const c = await checkAccount(acct, undefined, { part: 'channels' });
  assert.strictEqual(c.channels, 2500);
  // The same download picks the channel to test: from the middle, not channel 1.
  assert.strictEqual(c.streamPending, true);
  assert.strictEqual(c.streamPick.name, `Ch ${c.streamPick.id}`);
  assert.ok(Math.abs(Number(c.streamPick.id) - 1250) <= 125, `picked ${c.streamPick.id}, not near the middle`);
  assert.deepStrictEqual(streamRequests, [], 'counting opens no stream');
});

test('an expired account is reported without downloading its channel list', async () => {
  listRequests.length = 0;
  const r = await checkAccount(xtream('expired'));
  assert.strictEqual(r.status, 'Expired');
  assert.strictEqual(r.channels, null);
  assert.strictEqual(r.channelsPending, undefined, 'nothing left to count');
  assert.deepStrictEqual(listRequests, []);
});

test('no expiry and trial accounts read as such; a rejected login is not "ok"', async () => {
  const f = await checkAccount(xtream('forever'));
  assert.strictEqual(f.expDate, null);
  assert.strictEqual(f.isTrial, true);
  const bad = await checkAccount(xtream('nobody'));
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.status, 'Invalid login');
});

test('an unreachable server fails that one account with a reason', async () => {
  const r = await checkAccount({ type: 'xtream', server: 'http://127.0.0.1:1', username: 'good', password: 'p' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 'Unreachable');
  assert.ok(r.error);
});

test('per host: one request at a time, the gap apart, across lookups, lists and streams; another host runs alongside', async () => {
  requests.length = 0;
  await Promise.all([
    checkAccount(xtream('good')),
    checkAccount(xtream('forever')),
    checkAccount(xtream('good'), undefined, { part: 'channels' }), // a channel-list download counts too
    testStream(xtream('good')), // connections, the two lists, then the page's five streams
    checkAccount(xtream('expired')),
    checkAccount(xtream('good', baseB)),
    checkAccount(xtream('forever', baseB)),
  ]);
  const on = (b) => requests.filter((r) => r.host === hostOf(b)).sort((x, y) => x.start - y.start);
  const a = on(base);
  assert.strictEqual(a.length, 12);
  for (let i = 1; i < a.length; i += 1) {
    const gap = a[i].start - a[i - 1].end;
    assert.ok(gap >= GAP_MS - 10, `request ${i} started ${gap} ms after the one before ended (${a[i - 1].action || a[i - 1].path} -> ${a[i].action || a[i].path})`);
  }
  const b = on(baseB);
  assert.strictEqual(b.length, 2);
  // Asked for last, yet done long before the first host's queue.
  assert.ok(b[1].end < a[a.length - 1].start, 'the second host waited for the first');
});

test('the channel scan counts keys split across chunk boundaries and keeps their entries whole', async () => {
  const text = '[{"name":"A","stream_id":1},{"name":"B \\"2\\"","stream_id":"2"},{"name":"C","stream_id":3}]';
  for (let size = 1; size <= 12; size += 1) {
    const parts = [];
    for (let i = 0; i < text.length; i += size) parts.push(Buffer.from(text.slice(i, i + size)));
    const { count, samples } = await _test.scanLiveStreams(Readable.from(parts));
    assert.strictEqual(count, 3, `chunk size ${size}`);
    assert.deepStrictEqual(samples.map((s) => [s.index, s.id, s.name]), [[0, '1', 'A'], [1, '2', 'B "2"'], [2, '3', 'C']], `chunk size ${size}`);
  }
});

test('the test channel follows the stream test: US/HD first, no headings, events, adult or radio; ties go to the middle', () => {
  const s = (index, name, extra = {}) => ({ index, name, id: String(index), ...extra });
  const pick = (list, total = 100) => _test.pickTestStream(list, total).name;
  assert.strictEqual(pick([s(0, 'Ch 0'), s(40, 'Ch 40'), s(60, 'Ch 60'), s(99, 'Ch 99')]), 'Ch 40', 'nearest the middle, never just the first');
  assert.strictEqual(pick([s(0, 'Ch 0'), s(50, 'Kids TV'), s(90, 'US: CNN HD')]), 'US: CNN HD');
  assert.strictEqual(pick([
    s(10, '##### USA HD #####'), s(20, 'USA: Bears vs Lions HD'), s(30, 'US: XXX Adult HD', { adult: true }),
    s(40, 'US: Jazz FM', { radio: true }), s(80, 'Ch 80'),
  ]), 'Ch 80');
  assert.strictEqual(pick([s(10, 'USA: Bears vs Lions')]), 'USA: Bears vs Lions', 'an all-events list still gets a test');
  assert.strictEqual(_test.pickTestStream([], 0), null);
});

test('the stream test is the IPTV page\'s: its five picks from the account\'s own lineup, each through ffprobe with the player\'s User-Agent', async () => {
  requests.length = 0;
  streamRequests.length = 0;
  const r = await testStream(xtream('mixed'));
  // The page's rules (services/streamTest.js pickTestChannels): no adult
  // category, no event feed; the best of each category (CNN 45, Local 1 0,
  // Sky -5 for UK), then the overall ranking tops it up (Fox 45, Local 2 0).
  assert.deepStrictEqual(streamsOf('mixed').map((q) => q.path), [
    '/live/mixed/p/21.ts', '/live/mixed/p/41.ts', '/live/mixed/p/11.ts', '/live/mixed/p/22.ts', '/live/mixed/p/42.ts',
  ]);
  assert.ok(streamsOf('mixed').every((q) => q.ua === PLAYER_UA), 'the page test sends the player User-Agent');
  assert.deepStrictEqual(
    requests.filter((q) => q.action).map((q) => q.action),
    ['get_live_categories', 'get_live_streams'],
    'its channel list, as an add saves it',
  );
  assert.strictEqual(r.stream, 'plays');
  assert.strictEqual(r.streamStatus, 'healthy');
  assert.strictEqual(r.streamPasses, 5);
  assert.strictEqual(r.streamSamples, 5);
  assert.strictEqual(r.channels, MIXED.length);
  assert.deepStrictEqual(r.streamResults.map((x) => [x.name, x.status]), [
    ['US: CNN HD', 'passed'], ['Local 1', 'passed'], ['UK: Sky Sports 1', 'passed'], ['US: Fox News HD', 'passed'], ['Local 2', 'passed'],
  ]);
});

test('a channel that answers with a web page fails the page test, with ffprobe\'s reason', async () => {
  const r = await testStream(xtream('novideo'));
  assert.strictEqual(r.stream, 'noVideo');
  assert.strictEqual(r.streamPasses, 0);
  assert.strictEqual(r.streamSamples, 5);
  assert.match(r.streamReason, /^(?:Input\/output error|Invalid data found when processing input)$/); // ffmpeg 9, ffmpeg 8
  assert.ok(r.streamResults.every((x) => !/novideo|\/\//.test(x.error)), 'no URL or credentials in the reasons');
});

test('a provider that refuses its streams fails the page test with the HTTP status (403)', async () => {
  const r = await testStream(xtream('denied'));
  assert.strictEqual(r.stream, 'noVideo');
  assert.strictEqual(r.streamStatus, 'failing');
  assert.strictEqual(r.streamReason, 'HTTP 403 Forbidden');
});

test('an HTTP 456 on every stream (zzportal, 2026-11-03) reads as the page reads it: rejected, 0 of 5', async () => {
  const r = await testStream(xtream('blocked'));
  assert.strictEqual(r.stream, 'noVideo');
  assert.strictEqual(r.streamPasses, 0);
  assert.strictEqual(r.streamReason, 'Provider rejected stream (HTTP 4xx — IP block / anti-leech)');
});

test('five failed streams on one account do not pause the server: they are answers, not refusals', async () => {
  const own = await listen(panel);
  const r = await testStream(xtream('denied', own));
  assert.strictEqual(r.streamReason, 'HTTP 403 Forbidden');
  const next = await checkAccount(xtream('good', own));
  assert.strictEqual(next.status, 'Active', `the next check on that server: ${next.status} ${next.error || ''}`);
});

test('all connections in use: not tested, and no stream is opened', async () => {
  streamRequests.length = 0;
  const r = await testStream(xtream('full'));
  assert.deepStrictEqual(r, { stream: 'notTested', streamReason: 'all connections in use', activeConnections: 2, maxConnections: 2 });
  assert.deepStrictEqual(streamsOf('full'), [], 'a stream was opened on a full account');
});

test('a refusal met by the other process counts here too', () => {
  const until = Date.now() + 60000;
  require('../services/processEvents').emit('host-cooling', { host: 'elsewhere.invalid', until });
  assert.strictEqual(_test.hostStates.get('elsewhere.invalid').coolUntil, until);
});

test('a host that refuses 3 times in a row is left alone: queued and later checks answer "Not checked" at once, without a request', async () => {
  refusedHits = 0;
  const flood = (u) => xtream(u, baseC);
  const first = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((u) => checkAccount(flood(u))));
  assert.strictEqual(refusedHits, 3, 'requests went on after the third refusal');
  assert.deepStrictEqual(first.map((r) => r.status), ['Unreachable', 'Unreachable', 'Unreachable', 'Not checked', 'Not checked']);
  assert.ok(first.slice(0, 3).every((r) => r.refused), 'refusals are marked as such');
  const message = first[3].error;
  assert.strictEqual(message, `${hostOf(baseC)} started refusing requests, probably rate-limiting this connection. Try again in about 10 min.`);
  assert.strictEqual(first[2].hostRefusing, message, 'the third refusal tells the page the host is now refusing');
  assert.strictEqual(first[1].hostRefusing, undefined);

  const t = Date.now();
  const later = await Promise.all([
    checkAccount(flood('f')),
    checkAccount(flood('f'), undefined, { part: 'channels' }),
    checkAccount({ ...flood('f'), streamPick: { id: '1', name: 'Ch 1' } }, undefined, { part: 'stream' }),
  ]);
  assert.ok(Date.now() - t < GAP_MS, `took ${Date.now() - t} ms`);
  assert.strictEqual(refusedHits, 3, 'a request reached the refusing host during its cooldown');
  assert.deepStrictEqual(later, [
    { ok: false, status: 'Not checked', error: message, hostRefusing: message },
    { channels: null, channelsError: message, hostRefusing: message },
    { stream: 'notTested', streamReason: 'server started refusing requests', hostRefusing: message },
  ]);
  // Other hosts are not affected.
  assert.strictEqual((await checkAccount(xtream('good', baseB))).status, 'Active');
});

test('only refusals in a row count: an answer in between starts the count again', async () => {
  refusedHits = 0;
  const statuses = [];
  for (const u of ['x1', 'x2', 'ok1', 'x3', 'x4', 'ok2', 'x5']) statuses.push((await checkAccount(xtream(u, baseD))).status);
  assert.deepStrictEqual(statuses, ['Unreachable', 'Unreachable', 'Active', 'Unreachable', 'Unreachable', 'Active', 'Unreachable']);
  assert.strictEqual(refusedHits, 7, 'the host was left alone after refusals that were not in a row');
});

test('a Stalker box reports expiry and its channel total from one page of the list', async () => {
  const r = await checkAccount({ type: 'stalker', server: `${base}/c/`, mac: '00:1A:79:00:00:01' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.status, 'Active');
  assert.strictEqual(new Date(r.expDate * 1000).getFullYear(), 2027);
  assert.strictEqual(r.channels, 6855);
});

test('a Stalker box tests a channel from that page through create_link, as the player does', async () => {
  const box = { type: 'stalker', server: `${base}/c/`, mac: '00:1A:79:00:00:01' };
  const info = await checkAccount(box);
  assert.strictEqual(info.streamPending, true);
  assert.deepStrictEqual(info.streamPick, { cmd: 'ffmpeg http://localhost/play/live.php?mac=00:1A:79:00:00:01&stream=2002&extension=ts', name: 'US: CNN HD' });
  streamRequests.length = 0;
  const r = await checkAccount(box, undefined, { part: 'stream' });
  // The page's test on the first page of channels: a fresh create_link for each,
  // the channel's own stream id put back. CNN plays; the heading and the
  // channel without a stream id don't.
  assert.strictEqual(r.stream, 'plays');
  assert.deepStrictEqual(r.streamResults.map((x) => [x.name, x.status]), [
    ['US: CNN HD', 'passed'], ['##### USA #####', 'failed'], ['Local 3', 'failed'],
  ]);
  const played = streamRequests.find((q) => q.path === '/play/live.php');
  assert.strictEqual(played.query.get('stream'), '2002');
  assert.match(played.cookie, /mac=00:1A:79:00:00:01/);
});

test('a Stalker portal that logs in but sends nothing is not reported as Active', async () => {
  const r = await checkAccount({ type: 'stalker', server: `${base}/c/`, mac: '00:1A:79:00:00:02' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 'No response');
});

test('the route takes the stream part', async () => {
  // Auth is not what this tests: a pass-through stands in before the route loads it.
  const Module = require('node:module');
  const authPath = require.resolve('../middleware/authMiddleware');
  const stub = new Module(authPath);
  const pass = (req, res, next) => next();
  Object.assign(stub, { filename: authPath, loaded: true, exports: { authMiddleware: pass, requireAuth: pass } });
  require.cache[authPath] = stub;
  const express = require('express');
  const app = express().use(express.json()).use(require('../routes/accountCheck'));
  const api = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${api.address().port}/check-account`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'xtream', server: base, username: 'good', password: 'p', part: 'stream' }),
    });
    const r = await res.json();
    assert.strictEqual(r.stream, 'plays');
    assert.strictEqual(r.streamSamples, 5);
  } finally {
    api.closeAllConnections();
    api.close();
  }
});

test('the stream test reports each channel as it finishes', async () => {
  const seen = [];
  const r = await checkAccount(xtream('mixed'), undefined, { part: 'stream', onProgress: (p) => seen.push(p) });
  assert.strictEqual(r.streamPasses, 5);
  assert.deepStrictEqual(seen, [
    { stage: 'listing channels' },
    { done: 0, total: 5, channel: 'US: CNN HD' },
    { done: 1, total: 5, channel: 'Local 1' },
    { done: 2, total: 5, channel: 'UK: Sky Sports 1' },
    { done: 3, total: 5, channel: 'US: Fox News HD' },
    { done: 4, total: 5, channel: 'Local 2' },
    { done: 5, total: 5, channel: null },
  ]);
});

test('with progress, the route streams a line per channel before the result; without, one JSON reply', async () => {
  const express = require('express');
  // The auth pass-through from the test above is still in require.cache.
  const app = express().use(express.json()).use(require('../routes/accountCheck'));
  const api = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const post = (body) => fetch(`http://127.0.0.1:${api.address().port}/check-account`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    const res = await post({ type: 'xtream', server: base, username: 'mixed', password: 'p', part: 'stream', progress: true });
    assert.match(res.headers.get('content-type'), /application\/x-ndjson/);
    const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l));
    assert.deepStrictEqual(lines.slice(0, -1).map((l) => l.progress && (l.progress.stage || `${l.progress.done}/${l.progress.total}`)),
      ['listing channels', '0/5', '1/5', '2/5', '3/5', '4/5', '5/5']);
    assert.strictEqual(lines.at(-1).result.streamPasses, 5);

    const plain = await post({ type: 'xtream', server: base, username: 'mixed', password: 'p', part: 'stream' });
    assert.match(plain.headers.get('content-type'), /application\/json/);
    assert.strictEqual((await plain.json()).streamSamples, 5);
  } finally {
    api.closeAllConnections();
    api.close();
  }
});
