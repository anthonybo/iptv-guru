/**
 * The Channels page's faceted table (2026-11-23): services/channelCatalogService.
 * Every account copy, narrowed by search and filters with counts, each carrying
 * its last real stream test. ffprobe is faked through testChannel's `exec`.
 * Runs against iptvguru_test (skipped without it).
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.CHANNEL_SLOW_MS = '150';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const catalog = require('../services/channelCatalogService');

const USER = 992100;
const A = 992101; // polarbear.mov
const B = 992102; // kstv.us
const ids = [A, B];
const F = (q) => catalog.parseFilters(q);

let available = false;
const cleanup = async () => {
    await pg.query('DELETE FROM multiview_streams WHERE user_id = $1', [USER]);
    for (const id of ids) await pg.query(`DROP TABLE IF EXISTS iptv_channels_p_${id}`);
    await pg.query('DELETE FROM iptv_channels_search WHERE source_id = ANY($1)', [ids]);
    await pg.query('DELETE FROM iptv_sources WHERE id = ANY($1)', [ids]);
    await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};
before(async () => {
    try { await pg.query('SELECT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'catalog-test', 'catalog-test@x.invalid', 'x')`, [USER]);
    await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url, channel_count) VALUES
        ($1, $3, 'acct-a', 'xtream', 'http://polarbear.mov:80', 4), ($2, $3, 'acct-b', 'xtream', 'http://kstv.us:8080', 3)`, [A, B, USER]);
    const rows = [
        [A, 'a1', 'SP - ESPN 2 HD', 'Sports', 'espn2.es'], [A, 'a2', 'SP - ESPN NEWS HD', 'Sports', ''], [A, 'a3', 'Cartoon Toons', 'Kids', ''],
        [A, 'a4', '##### ESPN PLAY #####', 'Sports', ''],
        [A, 'a5', '', 'Radio', ''],
        [B, 'b4', '?? IRAN ??', 'Kids', ''],
        [B, 'b1', 'SP - ESPN 2 HD', 'Sports', 'espn2.es'], [B, 'b2', 'NCAAF 03: ESPNU', 'NCAAF', 'espnu.us'], [B, 'b3', 'Kids Zone', 'Kids', ''],
    ];
    for (const id of ids) await pg.ensureChannelsPartition(id);
    for (const [src, cid, name, cat, tvg] of rows) {
        await pg.query(`INSERT INTO iptv_channels (channel_id, source_id, name, stream_url, group_title, category, tvg_id, source_type, source_url)
                        VALUES ($1, $2, $3, $4, $5, $5, $6, 'xtream', 'http://x.invalid')`, [cid, src, name, `http://x.invalid/live/u/p/${cid}.ts`, cat, tvg]);
        await pg.query(`INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, stream_url, group_title, tvg_id)
                        VALUES ($1, $2, $3, $4, 'x', $5, NULLIF($6, ''))`, [src, cid, USER, name, cat, tvg]);
    }
    await pg.transaction((client) => pg.recountSourceCategories(client, ids));
});
after(async () => {
    if (available) await cleanup();
    await pg.pool.end();
});
const it = (name, fn) => test(name, async (t) => { if (!available) return t.skip('no iptvguru_test database'); await fn(t); });
const names = (r) => r.rows.map((x) => `${x.name}@${x.host}`);

it('lists every account copy by name, hides divider and nameless rows, and filters by search, category, account and guide ID', async () => {
    const all = await catalog.listCopies(USER, F({}));
    assert.deepStrictEqual(names(all), ['Cartoon Toons@polarbear.mov', 'Kids Zone@kstv.us', 'NCAAF 03: ESPNU@kstv.us',
        'SP - ESPN 2 HD@polarbear.mov', 'SP - ESPN 2 HD@kstv.us', 'SP - ESPN NEWS HD@polarbear.mov', '?? IRAN ??@kstv.us']);
    // A search keeps its index's order unless a column is picked.
    assert.strictEqual(F({ search: 'espn' }).sort, 'match');
    assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ search: 'espn' }))).sort(),
        ['NCAAF 03: ESPNU@kstv.us', 'SP - ESPN 2 HD@kstv.us', 'SP - ESPN 2 HD@polarbear.mov', 'SP - ESPN NEWS HD@polarbear.mov']);
    assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ search: 'espn', sort: 'name' }))),
        ['NCAAF 03: ESPNU@kstv.us', 'SP - ESPN 2 HD@polarbear.mov', 'SP - ESPN 2 HD@kstv.us', 'SP - ESPN NEWS HD@polarbear.mov']);
    assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ category: ['Kids', 'NCAAF'] }))), ['Cartoon Toons@polarbear.mov', 'Kids Zone@kstv.us', 'NCAAF 03: ESPNU@kstv.us', '?? IRAN ??@kstv.us']);
    assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ search: 'espn', source: String(B), sort: 'name' }))), ['NCAAF 03: ESPNU@kstv.us', 'SP - ESPN 2 HD@kstv.us']);
    assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ guide: 'has' }))), ['NCAAF 03: ESPNU@kstv.us', 'SP - ESPN 2 HD@polarbear.mov', 'SP - ESPN 2 HD@kstv.us']);
    const page = await catalog.listCopies(USER, F({ limit: '4' }));
    assert.strictEqual(page.rows.length, 4);
    assert.strictEqual(page.hasMore, true);
    assert.strictEqual((await catalog.listCopies(USER, F({ limit: '4', page: '2' }))).hasMore, false);
});

it('a name-ordered list opens on real names: punctuation-led ones come last', async () => {
    const all = (await catalog.listCopies(USER, F({}))).rows.map((r) => r.name);
    assert.strictEqual(all[0], 'Cartoon Toons');
    assert.strictEqual(all[all.length - 1], '?? IRAN ??');
    const kids = (await catalog.listCopies(USER, F({ category: 'Kids' }))).rows.map((r) => r.name);
    assert.deepStrictEqual(kids, ['Cartoon Toons', 'Kids Zone', '?? IRAN ??']);
    // Paging runs through both groups without repeating or losing a row.
    const p1 = (await catalog.listCopies(USER, F({ limit: '4' }))).rows.map((r) => r.name);
    const p2 = (await catalog.listCopies(USER, F({ limit: '4', page: '2' }))).rows.map((r) => r.name);
    assert.deepStrictEqual([...p1, ...p2], all);
});

it('an account saved moments ago lists its channels before its search rows are rebuilt', async () => {
    // As right after a save: queued for the rebuild, its search rows not there yet.
    const saved = (await pg.query('SELECT * FROM iptv_channels_search WHERE source_id = $1', [B])).rows;
    await pg.query('DELETE FROM iptv_channels_search WHERE source_id = $1', [B]);
    await pg.query('INSERT INTO channel_search_pending (source_id) VALUES ($1) ON CONFLICT DO NOTHING', [B]);
    const keptCounts = (await pg.query('SELECT * FROM iptv_source_categories WHERE source_id = $1', [B])).rows;
    await pg.query('DELETE FROM iptv_source_categories WHERE source_id = $1', [B]);
    try {
        // Its categories too, counted from its own channels.
        assert.deepStrictEqual((await catalog.facets(USER, F({ source: String(B) }))).categories.map((c) => [c.name, c.count]),
            [['Kids', 2], ['NCAAF', 1], ['Sports', 1]]);
        assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ source: String(B) }))),
            ['Kids Zone@kstv.us', 'NCAAF 03: ESPNU@kstv.us', 'SP - ESPN 2 HD@kstv.us', '?? IRAN ??@kstv.us']);
        // Picked together with an account that is ready: both, nothing twice.
        assert.strictEqual((await catalog.listCopies(USER, F({ source: `${A},${B}` }))).rows.length, 7);
        assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ source: String(B), search: 'espn', sort: 'name' }))),
            ['NCAAF 03: ESPNU@kstv.us', 'SP - ESPN 2 HD@kstv.us']);
    } finally {
        await pg.query('DELETE FROM channel_search_pending WHERE source_id = $1', [B]);
        for (const r of keptCounts) {
            await pg.query('INSERT INTO iptv_source_categories (source_id, category, channel_count) VALUES ($1, $2, $3)', [r.source_id, r.category, r.channel_count]);
        }
        for (const r of saved) {
            await pg.query(`INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, stream_url, group_title, tvg_id)
                            VALUES ($1, $2, $3, $4, $5, $6, $7)`, [r.source_id, r.channel_id, r.user_id, r.name, r.stream_url, r.group_title, r.tvg_id]);
        }
    }
});

it('a category is matched exactly as the provider named it: trailing spaces and commas kept', async () => {
    await pg.query(`INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name, stream_url, group_title) VALUES
        ($1, 'sp1', $2, 'Spaced One', 'x', 'USA '), ($1, 'cm1', $2, 'Comma One', 'x', 'News, Weather')`, [A, USER]);
    try {
        assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ category: 'USA ' }))), ['Spaced One@polarbear.mov']);
        assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ category: 'News, Weather' }))), ['Comma One@polarbear.mov']);
    } finally {
        await pg.query(`DELETE FROM iptv_channels_search WHERE channel_id IN ('sp1', 'cm1')`);
    }
});

it('sorts by account or category', async () => {
    assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ search: 'espn', sort: 'account' }))),
        ['SP - ESPN 2 HD@polarbear.mov', 'SP - ESPN NEWS HD@polarbear.mov', 'NCAAF 03: ESPNU@kstv.us', 'SP - ESPN 2 HD@kstv.us']);
    assert.strictEqual((await catalog.listCopies(USER, F({ sort: 'category', dir: 'desc' }))).rows[0].groupTitle, 'Sports');
});

it('counts each filter: kept per-account counts when nothing narrows, the matching copies when a search does', async () => {
    const plain = await catalog.facets(USER, F({}));
    assert.deepStrictEqual(plain.categories.map((c) => [c.name, c.count]), [['Sports', 4], ['Kids', 3], ['NCAAF', 1], ['Radio', 1]]);
    assert.deepStrictEqual(plain.accounts.map((a) => [a.host, a.count]), [['polarbear.mov', 4], ['kstv.us', 3]]);
    assert.strictEqual(plain.total, 7);
    assert.strictEqual(plain.guide, null);

    // A search: each filter's counts leave out its own selection.
    const s = await catalog.facets(USER, F({ search: 'espn', category: 'NCAAF' }));
    assert.deepStrictEqual(s.categories.map((c) => [c.name, c.count]), [['Sports', 3], ['NCAAF', 1]]);
    assert.deepStrictEqual(s.accounts.map((a) => [a.host, a.count]), [['kstv.us', 1]]);
    assert.strictEqual(s.total, 1);
    assert.deepStrictEqual(s.guide, { has: 1, missing: 0 });
    assert.deepStrictEqual(s.health, { ok: 0, slow: 0, failed: 0, untested: 1 });

    const cats = await catalog.facets(USER, F({ categoryQuery: 'ki' }));
    assert.deepStrictEqual(cats.categories.map((c) => c.name), ['Kids']);
});

it('tests copies with the stream test, stores each result, and skips an account Multi-View is playing from', async () => {
    await pg.query(`INSERT INTO multiview_streams (user_id, channel_id, name, url, source_id, source_type) VALUES ($1, 'b3', 'Kids Zone', 'x', $2, 'xtream')`, [USER, B]);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const exec = async (cmd, args) => {
        const url = args[args.length - 1];
        if (url.endsWith('/a2.ts')) throw Object.assign(new Error('Command failed'), { code: 1, stderr: 'Server returned 403 Forbidden (access denied)\n' });
        if (url.endsWith('/a3.ts')) await sleep(300);
        return { stdout: JSON.stringify({ streams: [{ codec_name: 'h264', width: 1280, height: 720 }] }) };
    };
    const seen = [];
    const r = await catalog.testCopies(USER, [{ sourceId: A, channelId: 'a1' }, { sourceId: A, channelId: 'a2' }, { sourceId: A, channelId: 'a3' }, { sourceId: B, channelId: 'b1' }],
        { exec, onResult: (x) => seen.push(`${x.channelId}:${x.status}`) });
    assert.strictEqual(r.tested, 3);
    assert.deepStrictEqual(seen, ['a1:ok', 'a2:failed', 'a3:slow', 'b1:skipped']);

    const rows = (await catalog.listCopies(USER, F({ search: 'espn' }))).rows;
    const a1 = rows.find((x) => x.id === 'a1');
    assert.strictEqual(a1.feedStatus, 'ok');
    assert.strictEqual(a1.resolution, '720p');
    assert.ok(a1.testedAt);
    assert.strictEqual(rows.find((x) => x.id === 'a2').feedError, 'HTTP 403 Forbidden');

    assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ health: 'failed,slow' }))), ['Cartoon Toons@polarbear.mov', 'SP - ESPN NEWS HD@polarbear.mov']);
    assert.deepStrictEqual(names(await catalog.listCopies(USER, F({ search: 'espn', health: 'untested', sort: 'name' }))), ['NCAAF 03: ESPNU@kstv.us', 'SP - ESPN 2 HD@kstv.us']);
    assert.deepStrictEqual((await catalog.facets(USER, F({}))).health, { ok: 1, slow: 1, failed: 1, untested: 4 });
    assert.deepStrictEqual((await catalog.facets(USER, F({ search: 'espn' }))).health, { ok: 1, slow: 0, failed: 1, untested: 2 });
});
