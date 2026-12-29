/**
 * The user's lists as TV apps read them, over real HTTP: the sign-in, channels, guide, playlist and
 * video, at the root and at /api/xtream. Fields and types are the ones Xtream apps expect.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.TV_START_MS = '1200';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const H = require('./helpers/streamHarness');
const { until, request, FINITE } = H;

const ffmpeg = H.installFakeFfmpeg();
const metrics = H.stub('services/metricsService', H.fakeMetrics());
let slots = {};
H.stub('services/vodSlots', { slotsFor: async () => slots });
const LIST = { id: 5, user_id: 7, name: 'Den', username: 'den', password: 'pw', source_ids: null, created_at: '2026-01-01T00:00:00Z' };
class ListError extends Error {}
H.stub('services/tvLists/lists', { ListError, byLogin: async (u, p) => (u === 'den' && p === 'pw' ? LIST : null) });
const CHANNELS = [
  { id: 41, number: 1, name: 'News "One" & Two', logo: 'http://l/1.png', category: 'News', epg_source_id: 'g', epg_channel_id: 'news' },
  { id: 12, number: 2, name: 'Hockey', logo: null, category: 'Sports', epg_source_id: null, epg_channel_id: null },
  { id: 99, number: 3, name: 'News Three', logo: null, category: 'News', epg_source_id: 'g', epg_channel_id: 'news' }
];
const feeds = {}; // channel id -> stream addresses, best first
let guide = [];
H.stub('services/tvLists/channels', { ofList: async () => CHANNELS });
H.stub('services/postgresService', {
  query: async (sql, params) => {
    if (/FROM epg_guide_programs/.test(sql)) return { rows: guide };
    if (/FROM tv_list_channels c/.test(sql)) {
      const c = CHANNELS.find((x) => x.id === params[1]);
      return { rows: c ? [{ id: c.id, name: c.name, only_chosen: false, feeds: [], guide_feeds: (feeds[c.id] || []).map((_, i) => ({ sourceId: i + 1, id: `f${c.id}` })) }] : [] };
    }
    if (/FROM iptv_channels c/.test(sql)) {
      const id = Number(params[1][0].slice(1));
      return { rows: feeds[id].map((f, i) => ({ source_id: i + 1, channel_id: `f${id}`, source_type: 'xtream', ...f })) };
    }
    return { rows: [] };
  }
});

const router = require('../routes/xtream');
const { forget } = require('../services/tvLists/feeds');
let provider; let server; let root;
const api = async (q, base = root) => (await request(`${base}/player_api.php?username=den&password=pw${q}`)).json();
const from = (path) => ({ stream_url: provider.base + path });

before(async () => {
  provider = await H.startProvider();
  const app = express();
  app.use('/api/xtream', router);
  app.use(router);
  app.get('*', (_req, res) => res.send('web page'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  root = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(() => { forget(); slots = {}; });
after(() => {
  ffmpeg.killAll(); ffmpeg.remove();
  provider.close(); server.closeAllConnections(); server.close();
  setTimeout(() => process.exit(process.exitCode || 0), 100).unref();
});

test('sign-in: the address the TV used, and a wrong password said the way apps read it', async () => {
  for (const base of [root, `${root}/api/xtream`]) {
    const { user_info: user, server_info: at } = await api('', base);
    assert.deepEqual([user.auth, user.status, user.username], [1, 'Active', 'den']);
    assert.deepEqual([at.url, at.port, at.server_protocol, at.timezone], ['127.0.0.1', new URL(root).port, 'http', 'UTC']);
    assert.match(at.time_now, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  }
  const wrong = await request(`${root}/player_api.php?username=den&password=no`);
  assert.deepEqual([wrong.status, await wrong.json()], [200, { user_info: { auth: 0 } }]);
  for (const p of ['/get.php?username=den&password=no', '/xmltv.php', '/live/den/no/41.ts']) assert.equal((await request(root + p)).status, 403, p);
});

test('channels keep their own ids and the list\'s order and categories', async () => {
  assert.deepEqual(await api('&action=get_live_categories'), [
    { category_id: '1', category_name: 'News', parent_id: 0 }, { category_id: '2', category_name: 'Sports', parent_id: 0 }]);
  const all = await api('&action=get_live_streams');
  assert.deepEqual(all.map((c) => [c.num, c.stream_id, c.category_id, c.epg_channel_id]), [[1, 41, '1', 'guru.41'], [2, 12, '2', 'guru.12'], [3, 99, '1', 'guru.99']]);
  assert.deepEqual((await api('&action=get_live_streams&category_id=1')).map((c) => c.stream_id), [41, 99]);
});

test('movies and series: empty lists, not something else', async () => {
  for (const a of ['get_vod_categories', 'get_vod_streams', 'get_series_categories', 'get_series']) assert.deepEqual(await api(`&action=${a}`), [], a);
});

test('one channel\'s guide: a list, with text in base64 and readable times', async () => {
  const start = new Date(Math.floor(Date.now() / 60e3) * 60e3 - 600e3);
  guide = [{ source_id: 'g', channel_id: 'news', title: 'Mañana', description: 'What & why', start, stop: new Date(start.getTime() + 3600e3) }];
  const { epg_listings: [p, ...rest] } = await api('&action=get_short_epg&stream_id=41&limit=4');
  assert.equal(rest.length, 0);
  assert.deepEqual([p.title, p.description].map((s) => Buffer.from(s, 'base64').toString()), ['Mañana', 'What & why']);
  assert.equal(p.start, start.toISOString().slice(0, 19).replace('T', ' '));
  assert.deepEqual([p.channel_id, p.start_timestamp], ['guru.41', String(start.getTime() / 1000)]);
  assert.equal((await api('&action=get_short_epg&stream_id=12&limit=2')).epg_listings.length, 2, 'a placeholder guide');
  assert.deepEqual(await api('&action=get_short_epg&stream_id=1'), { epg_listings: [] });
});

test('playlist and guide file name every channel the same way', async () => {
  const m3u = await (await request(`${root}/get.php?username=den&password=pw&type=m3u_plus&output=ts`)).text();
  const ids = [...m3u.matchAll(/tvg-id="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(m3u.split('\n').filter((l) => l.startsWith('http')), [41, 12, 99].map((id) => `${root}/live/den/pw/${id}.ts`));
  assert.match(m3u, /tvg-name="News  ?One  ?& Two"/);
  const res = await request(`${root}/xmltv.php?username=den&password=pw`);
  assert.match(res.headers['content-type'], /^application\/xml/);
  const xml = await res.text();
  assert.deepEqual([...xml.matchAll(/<channel id="([^"]*)"/g)].map((m) => m[1]), ids);
  for (const id of ids) assert.ok(xml.includes(`channel="${id}"`), `${id} has listings`);
  assert.ok(xml.includes('<display-name>News &quot;One&quot; &amp; Two</display-name>') && xml.includes('<desc>What &amp; why</desc>'));
});

test('video: every way an app asks for it', async () => {
  feeds[41] = [from('/finite/one')];
  for (const p of ['/live/den/pw/41.ts', '/live/den/pw/41', '/den/pw/41', '/den/pw/41.ts', '/api/xtream/live/den/pw/41.ts']) {
    forget();
    const res = await request(root + p);
    assert.deepEqual([res.status, res.headers['content-type']], [200, 'video/mp2t'], p);
    assert.ok((await res.body).equals(FINITE), p);
  }
  assert.equal((await request(`${root}/live/den/pw/7.ts`)).status, 404);
  assert.equal(await (await request(`${root}/api/thing/7`)).text(), 'web page', 'other pages are left alone');
});

test('a feed that is refused or silent is skipped; the TV just sees the next one', async () => {
  feeds[41] = [from('/status/403/a'), from('/finite/two')];
  const res = await request(`${root}/live/den/pw/41.ts`);
  assert.equal(res.status, 200);
  assert.ok((await res.body).equals(FINITE));
  const tried = provider.seen('/status/403/a').length;
  await (await request(`${root}/live/den/pw/41.ts`)).body;
  assert.equal(provider.seen('/status/403/a').length, tried, 'the failed feed rests: the next start goes straight to the good one');
});

test('an account with all its connections in use goes last', async () => {
  feeds[41] = [from('/finite/busy'), from('/finite/free')];
  slots = { 1: { state: 'full' }, 2: { state: 'free' } };
  await (await request(`${root}/live/den/pw/41.ts`)).body;
  assert.deepEqual([provider.seen('/finite/busy').length, provider.seen('/finite/free').length], [0, 1]);
});

test('no feed that plays: an error, not endless loading', async () => {
  feeds[41] = [from('/status/500/a')];
  assert.equal((await request(`${root}/live/den/pw/41.ts`)).status, 503);
  feeds[12] = [];
  assert.equal((await request(`${root}/live/den/pw/12.ts`)).status, 503);
});

test('when the TV leaves, the provider\'s connection closes too', async () => {
  feeds[41] = [from('/endless/one')];
  const open = await request(`${root}/live/den/pw/41.ts`);
  assert.ok(await until(() => open.received > 1880));
  open.hangUp();
  assert.ok(await until(() => provider.open['/endless/one'] === 0, 3000));
  assert.ok(await until(() => metrics.ends.length === metrics.starts.length, 2000));
  const head = await request(`${root}/live/den/pw/41.ts`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(provider.seen('/endless/one').length, 1, 'only looking opens nothing');
});
