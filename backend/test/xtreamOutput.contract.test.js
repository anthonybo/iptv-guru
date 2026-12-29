/**
 * The Xtream output (routes/xtream.js at /api/xtream) as external players use
 * it: player_api.php, get.php, xmltv.php, live/... and stream/..., with the
 * generated username and password and never a sign-in token. Written against
 * the single-file version before it was split up.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const H = require('./helpers/streamHarness');
const { until, request, rawJson, FINITE } = H;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xtream-out-'));
const m3uFile = path.join(tmp, 'list.m3u');
fs.writeFileSync(m3uFile, '#EXTM3U\n#EXTINF:-1,One\nhttp://x/1\n');
const CREATED = '2026-01-01T00:00:00.000Z';
const credentials = [
  { id: 1, user_id: 7, username: 'box', password: 'pw', m3u_file: m3uFile, created_at: CREATED },
  { id: 2, user_id: 8, username: 'empty', password: 'pw', m3u_file: path.join(tmp, 'gone.m3u'), created_at: CREATED }
];
const programs = [
  { channel_id: 'news.us', title: 'Morning', start: '20260102030405', stop: '20260102040405', description: 'Desc' },
  { channel_id: 'news.us', title: null, start: '20260102040405', stop: '20260102050405', description: null }
];
const queries = [];
H.stub('services/postgresService', {
  query: async (sql, params) => {
    queries.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
    if (/FROM credentials/.test(sql)) return { rows: credentials.filter((c) => c.username === params[0] && c.password === params[1]) };
    if (/DISTINCT source_id FROM epg_channels/.test(sql)) return { rows: [{ source_id: 'src1' }] };
    if (/FROM epg_programs/.test(sql)) return { rows: programs };
    return { rows: [], rowCount: 0 };
  }
});
const metrics = H.stub('services/metricsService', H.fakeMetrics());
H.stub('services/publishedEpgService', {});
const matched = { 7: [], 8: [] };
let recent = [];
H.stub('services/epgMatchService', {
  getMatchedChannelRows: async (userId) => matched[userId],
  getRecentProgramsForMatches: async () => recent.map((p) => ({ ...p })),
  liveCategoryNames: (rows) => [...new Set(rows.map((r) => r.group_title || null))].sort((a, b) => String(a).localeCompare(String(b)))
});
let events = [];
H.stub('services/liveEventsService', { getAllEvents: async () => events });
const direct = {};
H.stub('services/iptvDatabase', {
  connect: async () => ({ get: (sql, params, cb) => setImmediate(() => cb(null, params[1] === 7 ? direct[params[0]] : undefined)) })
});

const router = require('../routes/xtream');
let provider; let server; let base;
const api = (q) => request(`${base}/player_api.php?username=box&password=pw${q}`);

before(async () => {
  provider = await H.startProvider();
  const app = express();
  app.use('/api/xtream', router);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}/api/xtream`;
  const row = (id, name, group, streamPath, extra = {}) => ({
    iptv_channel_id: id, name, group_title: group, logo_url: null, epg_channel_id: null, stream_url: streamPath && provider.base + streamPath, source_type: 'xtream', ...extra
  });
  matched[7] = [
    row('xtream_10', 'News One', 'News', '/finite/one', { epg_channel_id: 'news.us', logo_url: 'http://l/1.png' }),
    row('xtream_11', 'Sports', 'Sports', '/endless/two'),
    row('xtream_12', 'No link', 'News', null),
    row('xtream_13', 'Refused', null, '/status/403/x'),
    row('stalker_14', 'Box', 'News', `/portal.php?action=create_link&cmd=${encodeURIComponent('ffmpeg http://localhost/finite/stored?stream=9&x=1')}`, { source_type: 'stalker', source_mac: '00:1A:79:01:02:03' })
  ];
  for (const r of matched[7]) direct[r.iptv_channel_id] = { channel_id: r.iptv_channel_id, name: r.name, url: r.stream_url, source_type: r.source_type, source_mac: r.source_mac };
});
after(() => {
  provider.close(); server.closeAllConnections(); server.close(); fs.rmSync(tmp, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode || 0), 100).unref();
});

test('routes and their order, none behind the sign-in step', () => {
  assert.deepStrictEqual(H.routesOf(router), [
    'GET /player_api.php', 'GET /get.php', 'GET /xmltv.php', 'GET /live/:username/:password/:streamFile', 'GET /stream/:channelId'
  ]);
});

test('missing and wrong logins, per endpoint', async () => {
  const at = async (p) => { const r = await request(base + p); return [r.status, r.headers['content-type'].split(';')[0], await r.text()]; };
  const missing = '{"error":"Missing username or password"}'; const wrong = '{"error":"Invalid credentials"}';
  assert.deepEqual(await at('/player_api.php?username=box'), [400, 'application/json', missing]);
  assert.deepEqual(await at('/player_api.php?username=box&password=no'), [403, 'application/json', wrong]);
  for (const p of ['/get.php', '/xmltv.php']) {
    assert.deepEqual(await at(p), [400, 'text/html', 'Missing username or password']);
    assert.deepEqual(await at(`${p}?username=box&password=no`), [403, 'text/html', 'Invalid credentials']);
  }
  assert.deepEqual(await at('/stream/xtream_10'), [400, 'application/json', missing]);
  assert.deepEqual(await at('/stream/xtream_10?username=box&password=no'), [403, 'application/json', wrong]);
  assert.deepEqual(await at('/live/box/no/1.ts'), [403, 'application/json', wrong]);
  assert.deepEqual(await at('/live/box/pw/1.mkv'), [400, 'application/json', '{"error":"Invalid stream format"}']);
});

test('player_api.php with no action: account and server info', async () => {
  queries.length = 0;
  const res = await api('');
  const body = await res.json();
  assert.deepEqual(body.user_info, {
    username: 'box', password: 'pw', message: 'Success', auth: 1, status: 'Active', exp_date: null, is_trial: '0', active_cons: '1',
    max_connections: '3', created_at: CREATED, allowed_output_formats: ['m3u8', 'ts']
  });
  const { timestamp_now, time_now, ...info } = body.server_info;
  assert.deepEqual(info, { url: base, port: '80', https_port: '443', server_protocol: 'http', rtmp_port: '1935', timezone: 'UTC' });
  assert.ok(Math.abs(timestamp_now - Date.now() / 1000) < 5 && !Number.isNaN(Date.parse(time_now)));
  assert.match(queries[1].sql, /^UPDATE credentials SET last_used/);
  assert.deepEqual(queries[1].params, [1]);
});

test('player_api.php: categories and streams share positions', async () => {
  const cats = await (await api('&action=get_live_categories')).json();
  assert.deepEqual(cats, [
    { category_id: '0', category_name: 'All', parent_id: 0 }, { category_id: '1', category_name: 'News', parent_id: 0 },
    { category_id: '2', category_name: 'Uncategorized', parent_id: 0 }, { category_id: '3', category_name: 'Sports', parent_id: 0 }
  ]);
  const all = await (await api('&action=get_live_streams')).json();
  assert.deepEqual(all[0], {
    num: 1, name: 'News One', stream_type: 'live', stream_id: 1, stream_icon: 'http://l/1.png', epg_channel_id: 'news.us', added: CREATED,
    category_id: '1', custom_sid: '', tv_archive: 0, direct_source: '', tv_archive_duration: 0, channel_id: 'xtream_10'
  });
  assert.deepEqual(all.map((c) => c.category_id), ['1', '3', '1', '2', '1']);
  const news = await (await api('&action=get_live_streams&category_id=1')).json();
  assert.deepEqual(news.map((c) => c.stream_id), [1, 3, 5], 'a filtered list keeps the full list\'s ids');
  assert.equal((await (await api('&action=get_live_streams&category_id=0')).json()).length, 5);
});

test('player_api.php: guide data', async () => {
  queries.length = 0;
  const one = await (await api('&action=get_short_epg&stream_id=1&limit=4')).json();
  assert.deepEqual(one, { epg_listings: { 'news.us': [
    { id: 'news.us_20260102030405', epg_id: 'news.us', title: 'Morning', lang: 'en', start: '20260102030405', end: '20260102040405',
      description: 'Desc', channel_id: 'news.us', start_timestamp: 1767323045, stop_timestamp: 1767326645 },
    { id: 'news.us_20260102040405', epg_id: 'news.us', title: 'Unknown', lang: 'en', start: '20260102040405', end: '20260102050405',
      description: '', channel_id: 'news.us', start_timestamp: 1767326645, stop_timestamp: 1767330245 }
  ] } });
  assert.deepEqual(queries.at(-1).params, [['news.us'], 4, ['src1']]);
  assert.match(queries.at(-1).sql, /AND source_id = ANY\(\$3::text\[\]\) AND stop_time >= \(NOW\(\) AT TIME ZONE 'UTC'\) ORDER BY channel_id, start_time LIMIT \$2$/);
  await (await api('&action=get_simple_data_table')).body;
  assert.deepEqual(queries.at(-1).params, [['news.us'], 100, ['src1']]);
  assert.deepEqual(await (await api('&action=get_short_epg&stream_id=2')).json(), { epg_listings: [] });
});

test('get.php: the saved playlist as a download', async () => {
  const res = await request(`${base}/get.php?username=box&password=pw&type=m3u_plus&output=ts`);
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^application\/x-mpegurl/);
  assert.equal(res.headers['content-disposition'], 'attachment; filename="playlist_box.m3u"');
  assert.equal(await res.text(), fs.readFileSync(m3uFile, 'utf8'));
  const gone = await request(`${base}/get.php?username=empty&password=pw`);
  assert.deepEqual([gone.status, await gone.text()], [404, 'M3U file not found']);
});

test('xmltv.php: real listings, a week of placeholders, LIVE during a game, and an empty guide', async () => {
  const empty = await request(`${base}/xmltv.php?username=empty&password=pw`);
  assert.equal(empty.status, 200);
  assert.match(empty.headers['content-type'], /^application\/xml/);
  assert.equal(empty.headers['content-disposition'], 'attachment; filename="epg_empty.xml"');
  assert.equal(await empty.text(), '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE tv SYSTEM "xmltv.dtd">\n<tv generator-info-name="IPTV Guru"></tv>');

  recent = [{ iptv_channel_id: 'xtream_10', epg_channel_id: 'news.us', channel_name: 'News One', title: 'Real & true', start_time: '2026-01-02 03:04:05', stop_time: '2026-01-02 04:04:05' }];
  const now = Date.now();
  events = [{ home_team: 'Ducks', away_team: 'Kings', event_start: new Date(now), event_end: new Date(now + 1000) }];
  matched[8] = [
    { iptv_channel_id: 'd1', name: 'Ducks TV', use_dummy_epg: true, enable_live_prefix: true },
    { iptv_channel_id: 'd2', name: 'Kings TV', use_dummy_epg: true, epg_channel_id: 'kings', auto_detect_live: true },
    { iptv_channel_id: 'd3', name: 'Ducks Plain', use_dummy_epg: true }
  ];
  const xml = await (await request(`${base}/xmltv.php?username=empty&password=pw`)).text();
  assert.match(xml, /<programme start="20260102030405 \+0000" stop="20260102040405 \+0000" channel="news.us">\n {4}<title>Real &amp; true<\/title>/);
  assert.equal(xml.match(/<programme /g).length, 1 + 3 * 56);
  const slot = new Date(now); slot.setUTCHours(Math.floor(slot.getUTCHours() / 3) * 3, 0, 0, 0);
  const at = `${slot.toISOString().replace(/[-:T]/g, '').slice(0, 14)} +0000`;
  assert.ok(xml.includes(`<programme start="${at}"`));
  const titles = (ch) => [...xml.matchAll(new RegExp(`channel="${ch}">\\n {4}<title>([^<]*)<`, 'g'))].map((m) => m[1]);
  assert.equal(titles('dummy_d1').filter((t) => t === 'ʟɪᴠᴇ Ducks TV').length >= 1, true);
  assert.ok(titles('dummy_d1').filter((t) => t === 'Ducks TV').length >= 54);
  assert.ok(titles('kings').includes('ʟɪᴠᴇ Kings TV'));
  assert.ok(titles('dummy_d3').every((t) => t === 'Ducks Plain'));
  assert.ok(xml.includes('<desc>Streaming on Ducks TV</desc>\n    <category>Live TV</category>'));
  matched[8] = []; recent = []; events = [];
});

// The two ways a player opens a channel answer the same way.
const ways = {
  'live/user/pass/N.ts': (n, ext = 'ts') => `${base}/live/box/pw/${n}.${ext}`,
  'stream/:channelId': (n) => `${base}/stream/${matched[7][n - 1] ? matched[7][n - 1].iptv_channel_id : 'nosuch'}?username=box&password=pw`
};
for (const [name, url] of Object.entries(ways)) {
  test(`${name}: bytes, headers, refusals and hang-up`, async () => {
    const res = await request(url(1));
    assert.equal(res.status, 200);
    assert.deepEqual(['content-type', 'transfer-encoding', 'cache-control', 'access-control-allow-origin'].map((h) => res.headers[h]),
      ['video/mp2t', 'chunked', 'no-cache, no-store, must-revalidate', '*']);
    assert.ok((await res.body).equals(FINITE));
    assert.match(provider.seen('/finite/one').at(-1).headers['user-agent'], /Chrome\/96/);

    const gone = await request(url(99));
    assert.deepEqual([gone.status, await gone.json()], [404, { error: 'Channel not found' }]);
    const none = await request(url(3));
    assert.deepEqual([none.status, await none.json()], [400, { error: 'No stream URL for this channel' }]);
    const refused = await rawJson(url(4));
    assert.equal(refused.status, 502);
    assert.equal(refused.headers['transfer-encoding'], undefined, 'an error a strict client can read');
    assert.deepEqual([refused.body.error, refused.body.status], ['Failed to fetch stream from source', 403]);

    const open = await request(url(2));
    assert.ok(await until(() => open.received > 1880));
    const key = metrics.starts.at(-1).key;
    const was = provider.open['/endless/two'];
    open.hangUp();
    assert.ok(await until(() => metrics.ends.includes(key), 2000), 'the hang-up is noticed');
    assert.ok(metrics.bytes > 0);
    assert.ok(await until(() => provider.open['/endless/two'] === was - 1, 2000), 'the provider connection closes with the player');
  });

  test(`${name}: Stalker gets a fresh link and the box headers`, async () => {
    provider.portalCmd = 'ffmpeg http://localhost/finite/fresh?stream=&play_token=t1';
    const res = await request(url(5));
    assert.ok((await res.body).equals(FINITE));
    const cookie = 'mac=00:1A:79:01:02:03; stb_lang=en; timezone=America/New_York';
    assert.equal(provider.seen('/portal.php').at(-1).headers.cookie, cookie);
    const got = provider.seen('/finite/fresh').at(-1);
    assert.equal(got.url, '/finite/fresh?stream=9&play_token=t1');
    assert.equal(got.headers.cookie, cookie);
    assert.equal(got.headers['x-user-agent'], 'Model: MAG250; Link: WiFi');
    assert.match(got.headers['user-agent'], /MAG200/);

    provider.portalStatus = 500; // the stored link is the fallback
    const asked = provider.seen('/finite/stored').length;
    assert.ok((await (await request(url(5))).body).equals(FINITE));
    assert.equal(provider.seen('/finite/stored').length, asked + 1);
    provider.portalStatus = 200;
  });
}

test('live/...m3u8 answers as a playlist; metrics name each way in', async () => {
  const res = await request(ways['live/user/pass/N.ts'](1, 'm3u8'));
  assert.equal(res.headers['content-type'], 'application/vnd.apple.mpegurl');
  await res.body;
  const live = metrics.starts.findLast((s) => s.type === 'xtream_api');
  assert.match(live.key, /^xtream_api_box_1_\d+$/);
  assert.deepEqual([live.channel, live.channelId, live.source, live.user, live.userId], ['News One', 1, 'xtream', 'box', 7]);
  const byId = metrics.starts.find((s) => s.type === 'xtream_direct');
  assert.match(byId.key, /^xtream_direct_xtream_10_\d+$/);
  assert.deepEqual([byId.channelId, byId.user, byId.userId], ['xtream_10', null, null]);
});
