/**
 * What services/epgService and services/cacheService do for their callers,
 * pinned so the code behind them can be moved between files safely:
 *  - Xtream: JSON API, M3U fallback, disk cache, stale-cache fallback on 403,
 *    account info with retries,
 *  - the legacy XMLTV loader (download, parse, 24 h disk cache, test source),
 *  - guide search and the summary,
 *  - the cache files, including the chunked form of large sources.
 * All traffic goes to a server on 127.0.0.1 started here.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');

const epgService = require('../services/epgService');
const cacheService = require('../services/cacheService');
const configService = require('../services/configService');
const iptvDatabase = require('../services/iptvDatabase');
const xmltvParser = require('../services/xmltvParser');
const { buildXmltv, makeFixture } = require('./helpers/xmltvFixture');
const { createFakeDbService } = require('./helpers/fakeDbService');

const CACHE = path.join(__dirname, '../cache');
const xml = buildXmltv({ channels: 3, programsPerChannel: 4 });
const live = [
    { stream_id: 7, name: 'Seven', stream_type: 'live', category_id: '1', epg_channel_id: 'seven.us', stream_icon: 'i.png', added: '5' },
    { stream_id: 8, stream_type: 'movie', category_id: '9', added: '6', custom_sid: 's', tv_archive: 1, direct_source: 'd', tv_archive_duration: 3 },
    { stream_id: 7, name: 'Seven again', stream_type: 'live', category_id: '1' }
];
const m3u = ['#EXTM3U',
    '#EXTINF:-1 tvg-id="a.us" tvg-logo="l.png" group-title="News",Alpha',
    'http://p.example/live/u/p/11.ts',
    '#EXTINF:-1,Beta',
    'http://p.example/live/u/p/12.ts'].join('\n');

let server, base, preexisting;
const hits = [];
const state = { accountFailures: 0 };

before(async () => {
    fs.mkdirSync(CACHE, { recursive: true });
    preexisting = new Set(fs.readdirSync(CACHE));
    server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x');
        hits.push({ path: u.pathname, action: u.searchParams.get('action'), ua: req.headers['user-agent'], accept: req.headers.accept });
        const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
        const user = u.searchParams.get('username');
        if (u.pathname === '/guide.xml') return res.end(xml);
        if (u.pathname === '/guide.xml.gz') return res.end(zlib.gzipSync(xml));
        if (u.pathname === '/player_api.php') {
            if (user === 'blocked') return json({}, 403);
            const action = u.searchParams.get('action');
            if (action === 'get_live_categories') return json([{ category_id: '1', category_name: 'Sports' }]);
            if (action === 'get_live_streams') return json(user === 'm3uonly' ? [] : live);
            if (user === 'gone') return json({}, 404);
            if (state.accountFailures-- > 0) return json({}, 503);
            return json({ user_info: { exp_date: '99', max_connections: '2', active_cons: '1', status: 'Active', is_trial: '1', created_at: '3' } });
        }
        if (u.pathname === '/get.php' && user === 'm3uonly') return res.end(m3u);
        res.writeHead(403); res.end();
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    server.close();
    for (const f of fs.readdirSync(CACHE)) {
        if (!preexisting.has(f)) fs.rmSync(path.join(CACHE, f), { recursive: true, force: true });
    }
    setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
});

const xtreamCacheFile = (user) => path.join(CACHE, `${`${base}:${user}:pw`.replace(/[/\\:]/g, '_')}_channels.json`);

test('Xtream channels come from the JSON API, de-duplicated and cached', async () => {
    const stages = [];
    const r = await epgService.loadXtreamEPG(base, 'json', 'pw', { forceRefresh: true, onProgress: (p) => stages.push(`${p.stage}:${p.percent}`) });
    assert.strictEqual(r.success, true);
    assert.strictEqual(r.fromCache, false);
    assert.strictEqual(r.url, `${base}/`);
    assert.deepStrictEqual(r.channels, [
        { id: 'xtream_7', name: 'Seven', logo: 'i.png', group: 'Sports', url: `${base}/live/json/pw/7.ts`, epgChannelId: 'seven.us', streamType: 'live', added: '5', categoryId: '1', customSid: null, tvArchive: 0, directSource: null, tvArchiveDuration: 0 },
        { id: 'xtream_8', name: 'Channel 8', logo: null, group: 'Uncategorized', url: `${base}/movie/json/pw/8`, epgChannelId: null, streamType: 'movie', added: '6', categoryId: '9', customSid: 's', tvArchive: 1, directSource: 'd', tvArchiveDuration: 3 }
    ]);
    assert.deepStrictEqual(stages, ['connecting:15', 'processing:50', 'complete:100']);
    assert.match(hits.at(-1).ua, /^Mozilla\/5\.0 \(Windows NT 10\.0/);
    assert.strictEqual(hits.at(-1).accept, 'application/json, */*');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(xtreamCacheFile('json'), 'utf8')), r.channels);

    const before = hits.length;
    const again = await epgService.loadXtreamEPG(base, 'json', 'pw');
    assert.strictEqual(again.fromCache, true);
    assert.deepStrictEqual(again.channels, r.channels);
    assert.strictEqual(hits.length, before, 'a cached load makes no request');

    const one = await epgService.loadXtreamEPG(base, 'json', 'pw', { forceRefresh: true, maxChannelsToProcess: 1 });
    assert.strictEqual(one.channels.length, 1);
});

test('Xtream falls back to the M3U list when the JSON list is empty', async () => {
    const r = await epgService.loadXtreamEPG(`${base}/`, 'm3uonly', 'pw', { forceRefresh: true });
    assert.strictEqual(r.success, true);
    assert.deepStrictEqual(r.channels.map((c) => [c.id, c.name, c.group, c.epgChannelId, c.logo, c.url]), [
        ['xtream_11', 'Alpha', 'News', 'a.us', 'l.png', 'http://p.example/live/u/p/11.ts'],
        ['xtream_12', 'Beta', 'Uncategorized', null, null, 'http://p.example/live/u/p/12.ts']
    ]);
    assert.strictEqual(hits.at(-1).accept, '*/*');
});

test('a blocked provider gives an error, or the saved channels when there are some', async () => {
    const failed = await epgService.loadXtreamEPG(base, 'blocked', 'pw', { forceRefresh: true });
    assert.deepStrictEqual([failed.success, failed.channels, failed.url], [false, [], base]);
    assert.match(failed.error, /JSON API "HTTP error 403: Forbidden" and M3U fallback "HTTP error 403: Forbidden"/);

    fs.writeFileSync(xtreamCacheFile('blocked'), JSON.stringify([{ id: 'xtream_1' }]));
    const stale = await epgService.loadXtreamEPG(base, 'blocked', 'pw', { forceRefresh: true });
    assert.deepStrictEqual([stale.success, stale.fromCache, stale.staleFallback, stale.channels], [true, true, true, [{ id: 'xtream_1' }]]);
    assert.match(stale.rateLimitedError, /403/);
});

test('account info: values, one retry after a 503, empty values on a hard failure', async () => {
    state.accountFailures = 1;
    assert.deepStrictEqual(await epgService.fetchXtreamAccountInfo(base, 'json', 'pw'), {
        exp_date: '99', max_connections: 2, active_connections: 1, account_status: 'Active', is_trial: 1, account_created_at: '3'
    });
    const before = hits.length;
    assert.deepStrictEqual(await epgService.fetchXtreamAccountInfo(base, 'gone', 'pw'), {
        exp_date: null, max_connections: null, active_connections: null, account_status: null, is_trial: 0, account_created_at: null
    });
    assert.strictEqual(hits.length, before + 1, 'a 404 is not retried');
});

test('an XMLTV source is downloaded, parsed and served from disk the second time', async () => {
    for (const name of ['guide.xml', 'guide.xml.gz']) {
        const url = `${base}/${name}`;
        const progress = [];
        const r = await epgService.loadSingleEpgSource(url, { onProgress: (p) => progress.push(p) });
        assert.deepStrictEqual([r.success, r.fromCache, r.url, r.channels.length, r.totalPrograms], [true, false, url, 3, 12]);
        assert.strictEqual(Object.values(r.programMap).flat().length, 12);
        assert.strictEqual(progress[0].stage, 'start');
        assert.strictEqual(progress.at(-1).stage, 'complete');
        assert.ok(progress.some((p) => p.stage === 'download_complete'));
        const id = crypto.createHash('md5').update(url).digest('hex');
        const meta = JSON.parse(fs.readFileSync(path.join(CACHE, `${id}_metadata.json`), 'utf8'));
        assert.deepStrictEqual([meta.url, meta.channelCount, meta.programCount], [url, 3, 12]);

        const before = hits.length;
        const again = await epgService.loadSingleEpgSource(url, { maxChannelsToProcess: 2 });
        assert.deepStrictEqual([again.success, again.cached, again.channels.length], [true, true, 2]);
        assert.strictEqual(hits.length, before);
    }
    assert.deepStrictEqual(fs.readdirSync(path.join(CACHE, 'temp')), [], 'downloads are removed');
});

test('source loading: Xtream links, the test source, and a source that fails', async () => {
    const x = await epgService.loadSingleEpgSource(`${base}/?username=json&password=pw`, { forceRefresh: true });
    assert.deepStrictEqual([x.success, x.channels.length], [true, 2]);

    const t = await epgService.loadSingleEpgSource('test://epg');
    assert.strictEqual(t.url, 'test://epg.source');
    assert.strictEqual(t.channels.length, 100);
    assert.strictEqual(t.channels[0].id, 'test_channel_1');
    assert.ok(t.channels[0].programs.length > 5 && t.channels[0].programs[0].title);

    const bad = await epgService.loadSingleEpgSource(`${base}/nope.xml`);
    assert.deepStrictEqual(bad, { url: `${base}/nope.xml`, error: 'HTTP error 403: Forbidden', channels: [], success: false });
});

test('all external sources: configured ones plus the enabled user ones', async () => {
    const saved = [configService.getConfig, iptvDatabase.connect];
    configService.getConfig = async () => ({ epgSources: [`${base}/guide.xml`] });
    iptvDatabase.connect = async () => ({ all: (sql, params, cb) => cb(null, /user_epg_sources WHERE enabled/.test(sql) ? [{ url: 'test://epg' }] : []) });
    try {
        const r = await epgService.loadAllExternalEPGs(null, {});
        assert.deepStrictEqual(r.map((s) => [s.url, s.channels.length]), [[`${base}/guide.xml`, 3], ['test://epg.source', 100]]);
    } finally {
        [configService.getConfig, iptvDatabase.connect] = saved;
    }
});

const soon = new Date(Date.now() + 3600e3).toISOString();
const later = new Date(Date.now() + 7200e3).toISOString();
const sources = [{
    url: 'u1', name: 'One', channels: [
        { id: 'c1', name: 'ESPN HD', icon: 'e.png', country: 'US', language: 'en', categories: ['Sports'], programs: [
            { title: 'Hockey Night', start: later, stop: later, category: 'Sports' },
            { title: 'News', description: 'hockey recap', start: soon, stop: later },
            { title: 'Hockey classics', start: '2001-01-01T00:00:00Z', stop: '2001-01-01T01:00:00Z' }] },
        { id: 'c2', name: 'Hockey Channel' }]
}];

test('guide search: channels first, then programmes by start time', () => {
    const r = epgService.searchEpg(sources, 'Hockey');
    assert.deepStrictEqual(r.map((x) => (x.isChannel ? x.title : x.program.title)), ['Channel: Hockey Channel', 'News', 'Hockey Night']);
    assert.strictEqual(r[1].program.channelId, 'c1');
    assert.strictEqual(epgService.searchEpg(sources, 'hockey', { includePast: true }).length, 4);
    assert.strictEqual(epgService.searchEpg(sources, 'hockey', { limit: 1 }).length, 1);
    assert.deepStrictEqual(epgService.searchEpg(sources, ' '), []);
    // The one caller passes the arguments the other way round and gets nothing.
    assert.deepStrictEqual(epgService.searchEpg('hockey', 'x'), []);
});

test('guide summary', () => {
    const s = epgService.getEpgSummary(sources);
    assert.deepStrictEqual([s.totalSources, s.totalChannels, s.totalPrograms], [1, 2, 3]);
    assert.deepStrictEqual(s.categoriesList, [{ name: 'Sports', count: 2 }]);
    assert.deepStrictEqual(s.countriesList, [{ name: 'US', count: 1 }]);
    assert.strictEqual(s.programTimespan.earliest, '2001-01-01T00:00:00.000Z');
    assert.deepStrictEqual(s.sourcesWithMostChannels, [{ url: 'u1', name: 'One', channelCount: 2, programCount: 3 }]);
});

test('cache files: plain, one per source, and chunked for large sources', async () => {
    const plain = path.join(CACHE, 'behaviour_plain.json');
    assert.strictEqual(cacheService.isCacheValid(plain), false);
    assert.strictEqual(cacheService.readCache(plain), null);
    assert.strictEqual(cacheService.writeCache(plain, { a: 1 }), true);
    assert.deepStrictEqual(cacheService.readCache(plain), { a: 1 });
    assert.strictEqual(cacheService.isCacheValid(plain), true);
    assert.ok(cacheService.getCacheRemainingHours(plain) > 1);
    fs.utimesSync(plain, new Date(), new Date(Date.now() - 25 * 3600e3));
    assert.strictEqual(cacheService.isCacheValid(plain), false);
    assert.strictEqual(cacheService.isCacheValid(plain, 48), true);
    assert.strictEqual(cacheService.getCacheRemainingHours(`${plain}.none`), 0);

    const all = cacheService.getEpgSourcesCachePath('behaviour');
    assert.strictEqual(all, path.join(CACHE, 'behaviour_epgSources.json'));
    assert.strictEqual(cacheService.getChannelsCachePath('k'), path.join(CACHE, 'k_channels.json'));
    const big = { isLargeSource: true, channels: [{ id: 'b' }], programs: [{ t: 1 }, { t: 2 }], channelMap: { b: 1 }, programMap: { b: [1] } };
    const small = { channels: [{ id: 's' }] };
    assert.strictEqual(cacheService.writeCache(all, { 'Big One': big, small }), true);
    assert.ok(fs.existsSync(path.join(`${all}_chunks`, 'big_one_metadata.json')));
    const { isLargeSource, ...bigBack } = big;
    assert.deepStrictEqual(cacheService.readEpgSourcesCache(all), { 'Big One': bigBack, small });
    const seen = [];
    assert.deepStrictEqual(await cacheService.loadEpgSourcesWithProgress(all, (k, p) => seen.push([k, p.percent])), { 'Big One': bigBack, small });
    assert.deepStrictEqual(seen, [['Big One', 50], ['small', 100]]);
    assert.strictEqual(cacheService.readEpgSourcesCache(`${all}.none`), null);
});

test('reading a cached guide file', () => {
    const file = path.join(CACHE, 'behaviour_one.json');
    fs.writeFileSync(file, JSON.stringify({ channels: [{ id: 1 }] }));
    assert.deepStrictEqual(cacheService.readJsonFromFile(file), { channels: [{ id: 1 }] });
    assert.strictEqual(cacheService.sanitizeFilename('A b/C.d'), 'a_b_c_d');
    assert.strictEqual(cacheService.isValidCacheStructure({ tv: { channel: [] } }), true);
    assert.strictEqual(cacheService.isValidCacheStructure([]), false);
});

test('the non-streaming XMLTV parser (EPG streaming switched off) saves the same rows', async () => {
    const db = createFakeDbService();
    const r = await xmltvParser.parseSinglePass(makeFixture('behaviour-single', { channels: 3, programsPerChannel: 4 }), 'src-single', null, db);
    assert.deepStrictEqual([r.channelCount, r.programCount, db.channels.length, db.programs.length], [3, 12, 3, 12]);
    assert.strictEqual(db.programs[0].sourceId, 'src-single');
    assert.strictEqual(xmltvParser.parseXMLTVTimestamp('20231115140000 -0530').toISOString(), '2023-11-15T19:30:00.000Z');
    assert.strictEqual(xmltvParser.parseXMLTVTimestamp('nonsense'), null);
});
