/**
 * Saving an account's channels during a bulk add (2026-11-02). One file, so
 * these run one after another: in parallel test files their DDL and held
 * locks on iptv_channels deadlocked each other.
 *
 * Partitions:
 * ensureChannelsPartition: a new account's iptv_channels partition is created
 * without ACCESS EXCLUSIVE on the parent. CREATE TABLE ... PARTITION OF queued
 * behind a running save (which holds ACCESS SHARE on the parent for its whole
 * TRUNCATE + COPY) and blocked every channel read meanwhile: 9.7 s / 7.9 s
 * during a bulk add on 2026-11-02.
 *
 * Progress and the EPG sync:
 * Bulk add, 2026-11-02: a 27k-channel save spent 279 s after its COPY and its
 * neighbour 339 s queued for the save slot, both with nothing sent to the UI
 * (the stall detector fires after 60 s of an unchanged message), and the first
 * one overlapped the EPG sync's guide-links rebuild (341 s vs 34 s without it).
 *
 *  - while queued and during the post-COPY steps, saveChannels reports a
 *    status that changes every few seconds
 *  - while a save runs, other processes see it (SAVE_LOCK) and the EPG sync
 *    waits (workers/saveYield)
 * Runs against iptvguru_test (skipped without it).
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.SAVE_WAIT_REPORT_MS = '200';
process.env.SAVE_FLAG_LINGER_MS = '300';
process.env.SEARCH_SYNC_QUIET_MS = '300';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const saveYield = require('../workers/saveYield');
const searchSync = require('../services/channelSearchSync');

const OLD = 990001;   // partition created the old way, for comparison
const NEW = 990002;
const BUSY = 990003;  // partition created while a save is running
const USER = 990100;
const A = 990101;     // saved accounts
const B = 990102;
const NAMES = 990004;     // names step: most of its names already known
const UNLOADED = 990005;  // added an hour ago, channels never saved
const FRESH = 990006;     // added just now, may still be loading
const LOADED = 990007;    // added an hour ago, has channels
const ids = [OLD, NEW, BUSY, A, B, NAMES, UNLOADED, FRESH, LOADED];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const channels = (src) => Array.from({ length: 50 }, (_, i) => ({
    id: `c${i}`, name: `Channel ${src}-${i}`, url: `http://x.invalid/${i}`, group_title: 'Test', source_type: 'm3u',
}));

let available = false;
const cleanup = async () => {
    for (const id of ids) await pg.query(`DROP TABLE IF EXISTS iptv_channels_p_${id}`);
    await pg.query('DELETE FROM iptv_channels_search WHERE source_id = ANY($1)', [ids]);
    await pg.query('DELETE FROM iptv_channel_names WHERE user_id = $1', [USER]);
    await pg.query('DELETE FROM iptv_sources WHERE id = ANY($1)', [ids]);
    await pg.query('DELETE FROM users WHERE id = $1', [USER]);
};
before(async () => {
    try { await pg.query('SELECT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); return; }
    await cleanup();
    await pg.query(`INSERT INTO users (id, username, email, password_hash) VALUES ($1, 'save-test', 'save-test@x.invalid', 'x')`, [USER]);
    for (const id of ids) {
        await pg.query(`INSERT INTO iptv_sources (id, user_id, name, type, url) VALUES ($1, $2, 'save test', 'm3u', $3)`,
            [id, USER, `http://x.invalid/${id}`]);
    }
    for (const id of [A, B]) await pg.ensureChannelsPartition(id);
});
after(async () => { if (available) await cleanup(); await pg.pool.end(); });
const it = (name, fn) => test(name, async (t) => { if (!available) return t.skip('no iptvguru_test database'); await fn(t); });

/** Everything about a partition that should not depend on how it was made. */
async function shape(id) {
    const rel = `iptv_channels_p_${id}`;
    const n = (s) => s.split(String(id)).join('N');
    const q = async (sql) => (await pg.query(sql, [rel])).rows.map((r) => n(Object.values(r).join(' | '))).sort();
    return {
        indexes: await q(`SELECT c.relname, pg_get_indexdef(i.indexrelid),
                                 (SELECT p.relname FROM pg_inherits h JOIN pg_class p ON p.oid = h.inhparent WHERE h.inhrelid = i.indexrelid) AS parent
                            FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = $1::regclass`),
        constraints: await q(`SELECT conname, contype, pg_get_constraintdef(oid), conparentid <> 0 AS inherited
                                FROM pg_constraint WHERE conrelid = $1::regclass`),
        triggers: await q(`SELECT tgname, tgfoid::regproc, tgparentid <> 0 AS inherited
                             FROM pg_trigger WHERE tgrelid = $1::regclass AND NOT tgisinternal`),
        columns: await q(`SELECT attname, format_type(atttypid, atttypmod), attnotnull, pg_get_expr(d.adbin, d.adrelid)
                            FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
                           WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped`),
        bound: await q(`SELECT pg_get_expr(relpartbound, oid) FROM pg_class WHERE oid = $1::regclass`),
    };
}

it('makes the same partition as CREATE TABLE ... PARTITION OF, and rows route to it', async () => {
    await pg.query(`CREATE TABLE iptv_channels_p_${OLD} PARTITION OF iptv_channels FOR VALUES IN (${OLD})`);
    assert.strictEqual(await pg.ensureChannelsPartition(NEW), `iptv_channels_p_${NEW}`);
    const a = await shape(OLD);
    const b = await shape(NEW);
    // The parent's indexes are there (fewer since migration 084 dropped unused ones), including
    // the name trigram index the save path flushes by name.
    assert.ok(a.indexes.length >= 5 && a.indexes.some((r) => r.includes('gin_trgm_ops')), 'the parent has its indexes');
    assert.ok(b.indexes.every((r) => !r.endsWith('| ')), 'every index is attached to a parent index');
    assert.deepStrictEqual(b, a);

    await pg.query(`INSERT INTO iptv_channels (channel_id, source_id, name) VALUES ('c1', $1, 'Test')`, [NEW]);
    const { rows } = await pg.query(`SELECT tableoid::regclass::text AS t FROM iptv_channels WHERE source_id = $1`, [NEW]);
    assert.deepStrictEqual(rows, [{ t: `iptv_channels_p_${NEW}` }]);
    assert.strictEqual(await pg.ensureChannelsPartition(NEW), `iptv_channels_p_${NEW}`, 'idempotent');
});

it('is not blocked by a running save on another partition', async () => {
    const save = await pg.pool.connect();
    try {
        // What saveChannels holds for a minute or more on a big account: the
        // TRUNCATE and the COPY's rows, uncommitted (ACCESS SHARE on the parent).
        await save.query('BEGIN');
        await save.query(`TRUNCATE TABLE iptv_channels_p_${OLD}`);
        await save.query(`INSERT INTO iptv_channels_p_${OLD} (channel_id, source_id, name) VALUES ('s1', ${OLD}, 'Saving')`);
        const t0 = Date.now();
        const made = await Promise.race([
            pg.ensureChannelsPartition(BUSY).then(() => 'created'),
            new Promise((r) => setTimeout(() => r('still waiting'), 6000)),
        ]);
        assert.strictEqual(made, 'created', `created while the save's transaction was open (${Date.now() - t0} ms)`);
    } finally {
        await save.query('ROLLBACK');
        save.release();
    }
    // Without the fix the CREATE is still queued: let it finish before cleanup.
    await pg.ensureChannelsPartition(BUSY);
});

/** Hold up saves at their last step (as a busy disk does) for `ms`. */
async function slowFinish(ms) {
    const c = await pg.pool.connect();
    await c.query('BEGIN');
    await c.query('LOCK TABLE iptv_sources IN SHARE MODE');   // the save's UPDATE waits
    return { done: sleep(ms).then(async () => { await c.query('COMMIT'); c.release(); }) };
}

it('reports while queued and during the post-COPY steps, with a message that keeps changing', async () => {
    const said = { [A]: [], [B]: [] };
    const blocker = await slowFinish(3500);
    const saveA = pg.saveChannels(channels(A), A, { onStatus: (m) => said[A].push(m) });
    await sleep(150);
    const saveB = pg.saveChannels(channels(B), B, { onStatus: (m) => said[B].push(m) });
    await blocker.done;
    assert.deepStrictEqual(await saveA, { saved: 50 });
    assert.deepStrictEqual(await saveB, { saved: 50 });

    const distinct = (list, prefix) => new Set(list.filter((m) => m.startsWith(prefix))).size;
    // Reports every 200 ms here; the message carries whole seconds.
    assert.ok(distinct(said[B], 'Waiting for another account to finish saving…') >= 3,
        `queued save keeps reporting: ${JSON.stringify(said[B])}`);
    assert.ok(said[A].some((m) => m.startsWith('Building channel search…')), JSON.stringify(said[A]));
    assert.ok(distinct(said[A], 'Finishing up…') >= 3, `the held last step keeps reporting: ${JSON.stringify(said[A])}`);
});

it('other processes can see a save running, and the EPG sync waits for it', async () => {
    await sleep(600);   // the previous test's flag lingers 300 ms
    const idle = await pg.pool.connect();
    try { assert.strictEqual(await saveYield.savesRunning(idle), false, 'nothing saving yet'); } finally { idle.release(); }
    const watcher = await pg.pool.connect();
    const blocker = await slowFinish(1200);
    const save = pg.saveChannels(channels(A), A);
    try {
        await sleep(200);
        assert.strictEqual(await saveYield.savesRunning(watcher), true, 'visible while the save runs');

        let syncResumed = 0;
        const sync = saveYield.waitWhileSaving(watcher, { pollMs: 100 }).then(() => { syncResumed = Date.now(); });
        await blocker.done;
        await save;
        const saveDone = Date.now();
        await sync;
        assert.ok(syncResumed >= saveDone, 'the sync resumed only after the save finished');
        assert.strictEqual(await saveYield.savesRunning(watcher), false, 'gone after the linger');
    } finally {
        await blocker.done;
        await save.catch(() => {});
        watcher.release();
    }
});

it('the names step skips names it already has, without reading their rows', async () => {
    // 2,000 channels, 1,990 of whose names iptv_channel_names already has.
    // ON CONFLICT DO NOTHING read the existing row of every one of them to
    // confirm the conflict: 25-55 s for 32k names on a cold cache (2026-11-02).
    await pg.ensureChannelsPartition(NAMES);
    const names = Array.from({ length: 2000 }, (_, i) => `Names test ${String(i).padStart(4, '0')}`);
    await pg.query(`INSERT INTO iptv_channels_p_${NAMES} (channel_id, source_id, name)
                    SELECT 'n' || i, $1, n FROM unnest($2::text[]) WITH ORDINALITY AS t(n, i)`, [NAMES, names]);
    await pg.query(`INSERT INTO iptv_channels_search (source_id, channel_id, user_id, name)
                    SELECT $1, 'n' || i, $2, n FROM unnest($3::text[]) WITH ORDINALITY AS t(n, i)`, [NAMES, USER, names]);
    await pg.query('INSERT INTO iptv_channel_names (user_id, name) SELECT $1, n FROM unnest($2::text[]) n', [USER, names.slice(10)]);
    // Analysed, as the live tables are: with a never-analysed 2,000-row
    // partition guessed at 1 row, Postgres scanned the user's names per lookup
    // instead of using the (user_id, name) key, and this failed on planner
    // guesses about tiny tables rather than on the code (2026-11-25).
    await pg.query(`ANALYZE iptv_channels_p_${NAMES}`);
    await pg.query('ANALYZE iptv_channel_names');
    // All-visible, as most of the live table is; another test file's open
    // transaction can hold that back, so retry briefly.
    for (let i = 0; i < 10; i++) {
        await pg.query('VACUUM iptv_channel_names');
        const v = (await pg.query(`SELECT relpages, relallvisible FROM pg_class WHERE relname = 'iptv_channel_names'`)).rows[0];
        if (v.relallvisible >= v.relpages) break;
        await sleep(300);
    }
    const client = await pg.pool.connect();
    try {
        await client.query('BEGIN');
        const fetched = async () => Number((await client.query(
            `SELECT pg_stat_get_xact_blocks_fetched('iptv_channel_names'::regclass) AS n`)).rows[0].n);
        const before = await fetched();
        const added = await pg.addChannelNames(NAMES, { client });
        const reads = (await fetched()) - before;
        assert.strictEqual(added, 10, 'only the 10 new names are inserted');
        assert.ok(reads < 400, `${reads} table-page reads of iptv_channel_names for 1,990 known names`);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
});

it('at startup, an account whose add died before its channels were saved is marked, with the reason', async () => {
    await pg.query(`UPDATE iptv_sources SET created_at = NOW() - INTERVAL '1 hour', channel_count = 0 WHERE id = $1`, [UNLOADED]);
    await pg.query(`UPDATE iptv_sources SET created_at = NOW() - INTERVAL '1 hour', channel_count = 100,
                           last_successful_refresh = NOW() - INTERVAL '1 hour', last_refresh_status = 'success' WHERE id = $1`, [LOADED]);
    const flagged = await pg.flagUnloadedSources();
    const rows = Object.fromEntries((await pg.query(
        'SELECT id, last_refresh_status, last_refresh_error FROM iptv_sources WHERE id = ANY($1)', [[UNLOADED, FRESH, LOADED]])).rows
        .map((r) => [r.id, r]));
    assert.ok(flagged.includes(UNLOADED));
    assert.strictEqual(rows[UNLOADED].last_refresh_status, 'error');
    assert.match(rows[UNLOADED].last_refresh_error, /never saved/);
    assert.strictEqual(rows[FRESH].last_refresh_status, null, 'an account added just now may still be loading');
    assert.strictEqual(rows[LOADED].last_refresh_status, 'success');
});

it('iptv_channels carries no English tsvector index (migration 073)', async () => {
    // No query used it, and it was ~60% of the work of saving an account's channels.
    const r = await pg.query(`SELECT indexname FROM pg_indexes
                               WHERE tablename = 'iptv_channels' AND indexdef ILIKE '%to_tsvector(%english%'`);
    assert.deepStrictEqual(r.rows.map((x) => x.indexname), []);
});

const searchRows = async (id) => Number((await pg.query('SELECT count(*) AS n FROM iptv_channels_search WHERE source_id = $1', [id])).rows[0].n);
const queued = async (id) => (await pg.query('SELECT queued_at FROM channel_search_pending WHERE source_id = $1', [id])).rows.length > 0;

it('a save queues its account instead of rebuilding its search rows; the batch rebuild fills them', async () => {
    // The rebuild inside each save was ~75% of the save (16 s of 21 s, 32k channels).
    await searchSync.runNow();
    await pg.query('DELETE FROM iptv_channels_search WHERE source_id = $1', [A]);
    await pg.query('DELETE FROM iptv_channel_names WHERE user_id = $1', [USER]);
    await pg.saveChannels(channels(A), A);
    assert.strictEqual(await searchRows(A), 0, 'the save itself no longer writes search rows');
    assert.ok(await queued(A), 'queued in the save transaction (survives a restart)');

    await searchSync.runNow();
    assert.strictEqual(await searchRows(A), 50);
    assert.ok(!(await queued(A)));
    const names = Number((await pg.query('SELECT count(*) AS n FROM iptv_channel_names WHERE user_id = $1', [USER])).rows[0].n);
    assert.strictEqual(names, 50, 'and their names are indexed');
});

it('accounts saved back to back are rebuilt together, once the saves go quiet', async () => {
    await searchSync.runNow();
    const { stats } = searchSync._test;
    const runs = stats.runs;
    await pg.saveChannels(channels(A), A);
    await pg.saveChannels(channels(B), B);
    await sleep(1500);   // quiet period is 300 ms in this file
    assert.strictEqual(stats.runs, runs + 1, 'one rebuild for both saves');
    assert.strictEqual(stats.batches.at(-1), 2, 'both accounts in one batch');
    assert.strictEqual(await searchRows(A), 50);
    assert.strictEqual(await searchRows(B), 50);
});

it('an account saved again while its rebuild ran is rebuilt again', async () => {
    await searchSync.runNow();
    await pg.saveChannels(channels(A), A);
    const before = searchSync._test.stats.batches.length;
    // Hold the rebuild at its per-account lock, then "save" A again meanwhile.
    const holder = await pg.pool.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT pg_advisory_xact_lock($1, $2)', [pg.SEARCH_ROWS_LOCK, A]);
    const run = searchSync.runNow();
    await sleep(300);
    await pg.query(`UPDATE channel_search_pending SET queued_at = now() WHERE source_id = $1`, [A]);
    await holder.query('COMMIT');
    holder.release();
    await run;
    // The pass finished A's first rebuild with A's queue row still newer, so it
    // rebuilt A again before stopping.
    assert.deepStrictEqual(searchSync._test.stats.batches.slice(before), [1, 1]);
    assert.ok(!(await queued(A)));
    assert.strictEqual(await searchRows(A), 50);
});

it('a long read of the channels does not hold up a save', async () => {
    // Another client's 4-minute transaction of ILIKE scans over iptv_channels
    // held a save's TRUNCATE for 210 s (2026-11-03).
    await pg.saveChannels(channels(A), A);
    const reader = await pg.pool.connect();
    await reader.query('BEGIN');
    await reader.query('SELECT count(*) FROM iptv_channels WHERE source_id = $1', [A]);
    const releaseReader = sleep(10000).then(async () => { await reader.query('COMMIT'); reader.release(); });
    const t0 = Date.now();
    const r = await pg.saveChannels(channels(A).map((c) => ({ ...c, name: `${c.name} v2` })), A);
    const ms = Date.now() - t0;
    assert.deepStrictEqual(r, { saved: 50 });
    assert.ok(ms < 7000, `saved in ${ms} ms while a reader held the channels open (it lets go at 10 s)`);
    const v2 = await pg.query(`SELECT count(*) AS n FROM iptv_channels WHERE source_id = $1 AND name LIKE '% v2'`, [A]);
    assert.strictEqual(Number(v2.rows[0].n), 50);
    await releaseReader;
});
