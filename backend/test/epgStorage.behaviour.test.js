/**
 * What routes/epg answers and what services/epgDatabaseService asks Postgres,
 * pinned so the code behind both can be moved between files safely. The
 * database, the services and the sign-in check are replaced here, so this needs
 * no rows; tests/savePrograms.test.js covers the real writes.
 *
 * SQL is compared by a short hash of its text and values. If you change a query
 * on purpose, put the new hash here in the same change.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { Writable } = require('stream');

const postgresService = require('../services/postgresService');
const auth = require('../middleware/authMiddleware');
let user = { id: 5 };
let authRuns = 0;
auth.authMiddleware = (req, res, next) => { authRuns += 1; req.user = user; next(); };

const epgQueryService = require('../services/epgQueryService');
const epgSourceService = require('../services/epgSourceService');
const epgMatchService = require('../services/epgMatchService');
const epgSyncService = require('../services/epgSyncService');
const liveEventsService = require('../services/liveEventsService');
const sessionStorage = require('../utils/session');
const epgDb = require('../services/epgDatabaseService');
const epgDbReal = { ...epgDb };

const hash = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 10);
const flat = (sql) => String(sql).replace(/\s+/g, ' ').trim();

// Short hashes of [sql text, values] per request or method; see the top.
const SQL = {
    matchedChannels: 'd0aeb82797', updateChannel: '6cc26ffbdd', deleteMatch: '8fca221d9d', dummy: '5e59e71344',
    renameCategory: '644292fd1a', channelPrograms: '46997c7d67',
    explicit: '1b8ffd9369', bundled: 'b7794c113b', public: '58b06921e2'
};
const DB_SQL = {
    saveSource: '52a1830c51', saveChannel: 'ca12221686', saveProgram: '19b8ccd916', saveChannels: 'f874edd1e6', savePrograms: 'b2f8c6ddf2',
    getSources: 'd8a365dc27', getChannelsBySourceId: '229de5bd5d', getAllChannels: '7560ba286e', getChannelById: '2026ea206f',
    getProgramsByChannelId: '50e4689e61', getChannelCount: '1640717439', getProgramCount: '793a961b00', searchChannels: '3c71074103',
    getStats: 'f992e79633', truncateAllEpgData: '4f1b31d1d7', clearSourceData: 'f50dd741ee', clearAllData: '862d1ba41d',
    dropIndexes: 'be0d740743', recreateIndexes: '6e3639c02b', updateSourceStats: 'ca4bd5c944', getChannelIdsBySource: '971e2260bc',
    ensureProgramsPartition: 'e36f5c42a4', dropProgramsPartition: 'ffb04b22f0', isProgramsPartitioned: 'e3ba66cd0e'
};

let sql = [];
let answers = [];
let copied = '';
const answer = async (text, params) => {
    sql.push([flat(text), params || null]);
    const next = answers.length ? answers.shift() : { rows: [], rowCount: 0 };
    if (next instanceof Error) throw next;
    return next;
};

let server, base;
const realQuery = postgresService.query;
before(async () => {
    postgresService.query = answer;
    const stats = async () => ({ sourceCount: 2, channelCount: 3, databasePath: 'pg' });
    // Kept out of Redis, which a running server may share.
    const sessions = new Map();
    sessionStorage.getSession = async (id) => sessions.get(id) || null;
    sessionStorage.createSession = async (id, v) => { sessions.set(id, { id, ...v }); return sessions.get(id); };
    sessionStorage.updateSession = sessionStorage.createSession;
    epgQueryService.getDatabaseStats = stats;
    epgQueryService.searchChannels = async (q) => [{ id: q }];
    epgQueryService.getCategories = () => ['A', 'B'];
    epgQueryService.getChannelById = async (id) => (id === 'none' ? null : { id, name: 'N' });
    epgSourceService.getEpgSourcesWithStats = async (u) => [{ id: 1, enabled: true, u }, { id: 2, enabled: false }];
    epgMatchService.getMatchedChannelsWithPrograms = async (u) => ({ channels: [], u });
    epgMatchService.saveMatch = async (...a) => { sql.push(['saveMatch', a]); };
    epgMatchService.deleteMatch = async (...a) => { sql.push(['deleteMatch', a]); };
    epgSyncService.startSync = (o) => ({ pid: o.force ? 2 : 1 });
    epgDb.getProgramsByChannelId = async (id) => [
        { title: 'old', start: '2001-01-01T00:00:00Z', stop: '2001-01-02T00:00:00Z' },
        { title: `on ${id}`, start: '2001-01-01T00:00:00Z', stop: '2999-01-01T00:00:00Z' }];
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/epg', require('../routes/epg'));
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/epg`;
});

after(async () => {
    server.close();
    server.closeAllConnections();
    postgresService.query = realQuery;
    try { await postgresService.pool.end(); } catch (_) { /* already closed */ }
    setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
});

async function call(method, url, { body, rows = [] } = {}) {
    sql = []; answers = rows; authRuns = 0;
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const json = await res.json();
    assert.strictEqual(authRuns, 1, `${method} ${url} checks sign-in once`);
    delete json.timestamp;
    return { status: res.status, json, cache: res.headers.get('cache-control') };
}

test('search, stats, sync and session endpoints', async () => {
    const found = { results: [{ id: 'espn' }], sourceCount: 2, channelCount: 3, matches: 1, message: 'Found 1 matches for "espn"' };
    let r = await call('GET', '/search?query=espn');
    assert.match(r.json.sessionId, /^db_\d+$/);
    delete r.json.sessionId;
    assert.deepStrictEqual(r.json, { ...found, term: 'espn' });
    r = await call('GET', '/search?query=e');
    assert.deepStrictEqual([r.status, r.json], [400, { error: 'Search query must be at least 2 characters' }]);
    assert.deepStrictEqual((await call('GET', '/debug/stats')).json, { stats: { sourceCount: 2, channelCount: 3, databasePath: 'pg' }, status: 'Database is operational', databasePath: 'pg' });
    assert.deepStrictEqual((await call('POST', '/parse', { body: { force: true } })).json, { status: 'EPG sync started', source: 'all sources', pid: 2 });

    assert.strictEqual((await call('POST', '/init', { body: {} })).status, 400);
    r = await call('POST', '/init', { body: { sessionId: 'behaviour1' } });
    assert.deepStrictEqual([r.json.success, r.json.sessionId, r.json.dbType], [true, 'behaviour1', 'postgresql']);
    r = await call('GET', '/behaviour1/search?term=espn');
    assert.deepStrictEqual(r.json, { ...found, term: 'espn', sessionId: 'behaviour1' });
    assert.deepStrictEqual((await call('GET', '/behaviour1/categories')).json, { success: true, sessionId: 'behaviour1', categories: ['A', 'B'], count: 2 });
    r = await call('GET', '/behaviour1/sources?enabled=true');
    assert.deepStrictEqual([r.json.sources, r.json.count, r.json.totalAvailable, r.json.enabledCount], [[{ id: 1, enabled: true, u: 5 }], 1, 2, 1]);

    const pair = { epgChannel: { id: 'e', name: 'E' }, m3uChannel: { id: 'm', name: 'M', sourceId: 9 }, useDummyEpg: true };
    r = await call('POST', '/behaviour1/match', { body: pair });
    assert.deepStrictEqual(r.json, { success: true, sessionId: 'behaviour1', message: 'EPG channel E matched to M3U channel M', matchCount: 1 });
    assert.deepStrictEqual(sql, [['saveMatch', ['behaviour1', 5, 'm', 'e', true, 9]]]);
    assert.strictEqual((await call('POST', '/behaviour1/match', { body: pair })).json.matchCount, 1, 'same channel replaces its match');
    assert.deepStrictEqual((await call('POST', '/behaviour1/match', { body: {} })).json.received, { hasEpgChannel: false, hasM3uChannel: false });
    assert.strictEqual((await call('DELETE', '/behaviour1/match/m')).json.message, 'Match deleted successfully');
    assert.deepStrictEqual(sql, [['deleteMatch', ['behaviour1', 5, 'm']]]);

    // The page keeps its session id over a server restart, which empties the memory they live in.
    assert.strictEqual((await call('GET', '/unknown/search?term=espn')).status, 200);
    r = await call('POST', '/unknown/match', { body: pair });
    assert.deepStrictEqual([r.status, r.json.matchCount], [200, 1]);
    assert.strictEqual((await call('POST', '/unknown/match', { body: { ...pair, m3uChannel: { id: 'm2', name: 'M2' } } })).json.matchCount, 2, 'kept in the session');
});

test('matched-channel endpoints of the editor', async () => {
    const row = { source_id: 1, iptv_channel_id: 'c', name: 'C' };
    let r = await call('GET', '/matched-channels', { rows: [{ rows: [{ ...row }] }, { rows: [{ id: 77, channel_id: 'c', source_id: 1, enable_live_prefix: true }] }] });
    assert.deepStrictEqual(r.json, { channels: [{ ...row, iptv_channel_table_id: 77, enable_live_prefix: 1 }], count: 1 });
    assert.strictEqual(hash(sql), SQL.matchedChannels);
    r = await call('GET', '/matched-channels-with-programs');
    assert.deepStrictEqual([r.json, r.cache], [{ channels: [], u: 5 }, 'no-cache, no-store, must-revalidate']);

    r = await call('PUT', '/matched-channels/c', { body: { name: 'n', logo: 'l', group_title: 'g' } });
    assert.deepStrictEqual([r.json.message, hash(sql)], ['Channel updated successfully', SQL.updateChannel]);
    r = await call('DELETE', '/matched-channels/3', { rows: [{ rowCount: 1 }] });
    assert.deepStrictEqual([r.json.message, hash(sql)], ['Channel match removed', SQL.deleteMatch]);
    assert.strictEqual((await call('DELETE', '/matched-channels/3')).status, 404);
    r = await call('PUT', '/matched-channels/3/dummy-epg', { body: { useDummyEpg: true }, rows: [{ rowCount: 1 }] });
    assert.deepStrictEqual([r.json, hash(sql)], [{ success: true, message: 'Dummy EPG enabled', useDummyEpg: true }, SQL.dummy]);
    assert.strictEqual((await call('PUT', '/matched-channels/3/dummy-epg', { body: {} })).status, 400);
    r = await call('POST', '/matched-channels/batch-update-category', { body: { oldCategory: 'o', newCategory: 'n' }, rows: [{ rowCount: 4 }] });
    assert.deepStrictEqual([r.json.message, hash(sql)], ['Category renamed, 4 channels updated', SQL.renameCategory]);
    r = await call('GET', '/channel-programs/c', { rows: [{ rows: [{ title: 't' }] }] });
    assert.deepStrictEqual([r.json, hash(sql)], [{ programs: [{ title: 't' }], count: 1 }, SQL.channelPrograms]);

    user = null;
    try {
        for (const [m, u] of [['GET', '/matched-channels'], ['GET', '/matched-channels-with-programs'], ['PUT', '/matched-channels/1'],
            ['DELETE', '/matched-channels/1'], ['PUT', '/matched-channels/1/dummy-epg'], ['POST', '/matched-channels/batch-update-category'],
            ['GET', '/published-channels-with-programs']]) {
            r = await call(m, u, { body: m === 'GET' ? undefined : {} });
            assert.deepStrictEqual([r.status, r.json], [401, { error: 'Authentication required' }], `${m} ${u}`);
        }
    } finally { user = { id: 5 }; }
});

test('published guide: real listings, and 7 days of blocks for channels without', async () => {
    const mk = (id, extra) => ({ iptv_channel_id: id, name: `Reds ${id}`, logo_url: 'l', stream_url: 's', group_title: 'g', epg_channel_id: `e${id}`, use_dummy_epg: false, auto_detect_live: false, enable_live_prefix: false, ...extra });
    epgMatchService.getMatchedChannelRows = async () => [mk('1'), mk('2', { use_dummy_epg: true, auto_detect_live: true })];
    epgMatchService.getRecentProgramsForMatches = async () => [{ iptv_channel_id: '1', title: 'Real', start_time: new Date(0), stop_time: '2025-11-19 04:35:00', categories: 'X' }];
    const day = 86400e3;
    liveEventsService.getAllEvents = async () => [{ event_start: new Date(Date.now() - 9 * day), event_end: new Date(Date.now() + 9 * day), home_team: 'Reds', away_team: '' }];
    let r = await call('GET', '/published-channels-with-programs', { rows: [{ rows: [{ id: 1 }] }] });
    assert.strictEqual(r.json.count, 2);
    assert.deepStrictEqual(r.json.channels[0], {
        id: '1', name: 'Reds 1', epgId: 'e1', logo: 'l', url: 's', groupTitle: 'g', useDummyEpg: false,
        programs: [{ title: 'Real', description: null, start: '1970-01-01T00:00:00.000Z', stop: '2025-11-19T04:35:00.000Z', category: 'X' }]
    });
    assert.strictEqual(r.json.channels[1].useDummyEpg, true);
    const blocks = r.json.channels[1].programs;
    assert.strictEqual(blocks.length, 56);
    assert.deepStrictEqual([blocks[0].title, blocks[0].description, blocks[0].category], ['ʟɪᴠᴇ Reds 2', 'Streaming on Reds 2', 'Live TV']);
    assert.match(blocks[0].start, /T00:00:00\.000Z$/);
    assert.match(blocks[55].start, /T21:00:00\.000Z$/);

    r = await call('GET', '/published-channels-with-programs');
    assert.deepStrictEqual([r.status, r.json.channels], [404, []]);
    epgMatchService.getMatchedChannelRows = async () => [];
    epgMatchService.getRecentProgramsForMatches = async () => [];
    r = await call('GET', '/published-channels-with-programs', { rows: [{ rows: [{ id: 1 }] }] });
    assert.deepStrictEqual([r.status, r.json.error], [404, 'No EPG data found. Your EPG data may need to refresh.']);
});

test('one channel: explicit match, then the provider guide, then public guides', async () => {
    assert.strictEqual((await call('GET', '/s1')).status, 400);
    const none = { rows: [] };
    const tvg = { rows: [{ tvg_id: 't', source_id: 9 }] };
    const names = { rows: [{ id: 1, name: 'Src' }] };
    let r = await call('GET', '/s1?channelId=c', { rows: [{ rows: [{ epg_channel_id: 'x' }] }, names] });
    assert.deepStrictEqual([r.json.matchSource, r.json.channel, r.json.currentProgram.title, r.json.programs.length, r.json.sources, r.cache],
        ['explicit', { id: 'x', name: 'N' }, 'on x', 2, names.rows, 'no-cache, no-store, must-revalidate']);
    assert.strictEqual(hash(sql), SQL.explicit);
    r = await call('GET', '/s1?channelId=c', { rows: [none, tvg, { rows: [{ id: 't' }] }, names] });
    assert.deepStrictEqual([r.json.matchSource, hash(sql)], ['bundled', SQL.bundled]);
    r = await call('GET', '/s1?channelId=c', { rows: [none, tvg, none, { rows: [{ id: 't', source_id: 3 }] }, names] });
    assert.deepStrictEqual([r.json.matchSource, hash(sql)], ['public', SQL.public]);
    r = await call('GET', '/s1?channelId=c', { rows: [none, none] });
    assert.deepStrictEqual(r.json, { success: true, channelId: 'c', channelInfo: null, programs: [], message: 'No EPG data available for this channel' });
    r = await call('GET', '/s1?channelId=c', { rows: [new Error('boom')] });
    assert.deepStrictEqual([r.status, r.json], [500, { error: 'Failed to get channel data: boom', success: false, channelId: 'c' }]);
});

test('epgDatabaseService asks Postgres the same things', async () => {
    const { pool } = postgresService;
    const saved = [pool.query, pool.connect];
    const copy = (q) => {
        const w = new Writable({ write(c, e, cb) { copied += c; cb(); } });
        assert.match(q.text, /COPY temp_epg_/);
        sql.push([flat(q.text)]);
        return w;
    };
    pool.query = answer;
    pool.connect = async () => ({ query: (q, p) => (typeof q === 'string' ? answer(q, p) : copy(q)), release: () => sql.push(['release']) });
    const run = async (name, rows, ...args) => {
        sql = []; answers = rows; copied = '';
        const out = await epgDbReal[name].apply(epgDb, args);
        return [hash([sql, copied]), out];
    };
    const n = { rows: [{ count: '2' }] };
    const T = new Date(0);
    const part = { rows: [{ x: 1 }] };
    const program = { id: 'p', channelId: 'c', sourceId: 's', title: 'a\tb\\', description: 'd\nn', start: T, stop: T, categories: ['<b>News</b> "x"', '&amp;'] };
    try {
        const got = {};
        for (const [name, rows, ...args] of [
            ['saveSource', [{ rows: [{ id: 's' }] }, part, part], { id: 's', name: 'n', url: 'u' }],
            ['saveChannel', [], { id: 'c', sourceId: 's', name: 'n' }],
            ['saveProgram', [], program],
            ['saveChannels', [], [{ id: 'c', sourceId: 's', name: 'a\tb' }]],
            ['savePrograms', [part], [program]],
            ['getSources', []], ['getChannelsBySourceId', [], 's'], ['getAllChannels', []],
            ['getChannelById', [], 'c'], ['getProgramsByChannelId', [], 'c', T, T],
            ['getChannelCount', [n]], ['getProgramCount', [n]], ['searchChannels', [], ' ESPN '], ['getStats', [n, n, n]],
            ['truncateAllEpgData', []], ['clearSourceData', [n, n], 's'], ['clearAllData', []],
            ['dropIndexes', []], ['recreateIndexes', []], ['updateSourceStats', [], 's', 1, 2],
            ['getChannelIdsBySource', [{ rows: [{ id: 'q' }] }], 's'],
            ['ensureProgramsPartition', [part, { rows: [] }], 'abc'], ['dropProgramsPartition', [part], 'abc'], ['isProgramsPartitioned', [part]]
        ]) {
            const [h, out] = await run(name, rows, ...args);
            got[name] = h;
            if (name === 'getStats') assert.deepStrictEqual(out, { sources: 2, channels: 2, programs: 2 });
            if (name === 'getChannelIdsBySource') assert.deepStrictEqual(out, new Set(['q']));
            if (name === 'ensureProgramsPartition') assert.strictEqual(out, 'epg_programs_p_abc');
        }
        assert.deepStrictEqual(got, DB_SQL);
        const [bad, out] = await run('ensureProgramsPartition', [], 'x"; DROP');
        assert.deepStrictEqual([bad, out], [hash([[], '']), null], 'an unsafe id never reaches SQL');
    } finally { [pool.query, pool.connect] = saved; }
});
