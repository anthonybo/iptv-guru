/**
 * Guide links must not depend on the order epg_channels rows come back in, and
 * must not be rebuilt when nothing they read changed.
 *
 * On 2026-11-02 every sync reloaded "EPG Share - US Locals" from an unchanged
 * file (563,576 programmes, 3-15 min each). The wanted-channel hash changed
 * each time because 187 call signs have two stations (KATU-DT, KATU-DT2) and
 * the first row of an unordered SELECT won; the reload rewrote epg_channels,
 * which reshuffled the order for the next run.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { buildLinks, buildLinksIfChanged } = require('../workers/guideLinks');

const SRC = 'us-locals';
const EPG = [
  { id: 'KATU-DT.us_locals1', source_id: SRC, name: 'KATU-DT' },
  { id: 'KATU-DT2.us_locals1', source_id: SRC, name: 'KATU-DT2' },
  { id: 'KAZT-CD.us_locals1', source_id: SRC, name: 'KAZT-CD' },
  { id: 'KAZT-DT.us_locals1', source_id: SRC, name: 'KAZT-DT' },
];
const FEEDS = [
  { source_id: 1, channel_id: 'a', name: 'US| ABC KATU PORTLAND', tvg_id: '' },
  { source_id: 1, channel_id: 'b', name: 'US| KAZT PHOENIX', tvg_id: '' },
];

/** Enough of Postgres for buildLinks; records the links it writes. */
function fakeDb(epgRows) {
  const written = [];
  return {
    written,
    query: async (sql, params) => {
      if (/FROM epg_channels WHERE id ~/.test(sql)) return { rows: epgRows.map((r) => ({ ...r })) };
      if (/pg_relation_size\('iptv_channels_search'\)/.test(sql)) return { rows: [{ n: 1 }] };   // one block
      if (/FROM iptv_channels_search\s+WHERE ctid >=/.test(sql)) return { rows: params[2] === '(0,0)' ? FEEDS : [] };
      if (/last_refresh_status/.test(sql)) return { rows: [{ id: 1, last_refresh_status: 'success', failures: 0 }] };
      if (/SELECT id, url FROM iptv_sources/.test(sql)) return { rows: [{ id: 1, url: 'http://10.0.0.1:8080' }] };
      if (/INSERT INTO new_guide_links/.test(sql)) { written.push(...params[2]); return { rows: [] }; }
      return { rows: [] };
    },
  };
}

test('the station a call sign links to does not depend on row order, and is the main (-DT) station', async () => {
  const a = fakeDb(EPG);
  const b = fakeDb([...EPG].reverse());
  await buildLinks(a, 1, { sourceIds: [SRC] });
  await buildLinks(b, 1, { sourceIds: [SRC] });
  assert.deepStrictEqual(a.written.sort(), ['KATU-DT.us_locals1', 'KAZT-DT.us_locals1']);
  assert.deepStrictEqual(b.written.sort(), a.written);
});

/** In-memory stand-in for the queries buildLinksIfChanged makes. */
function stateDb() {
  const state = new Map();
  const db = {
    accounts: 'acct-1',
    lineup: 'lineup-1',
    query: async (sql, params) => {
      if (/CREATE TABLE IF NOT EXISTS epg_guide_link_state/.test(sql)) return { rows: [] };
      if (/FROM (user_epg_sources|epg_source_choices)/.test(sql)) return { rows: [] };
      if (/to_regclass\('channel_search_pending'\)/.test(sql)) return { rows: [{ present: false }] };
      if (/FROM iptv_sources WHERE user_id/.test(sql)) return { rows: [{ h: db.accounts }] };
      if (/FROM epg_channels WHERE id ~/.test(sql)) return { rows: [{ h: db.lineup }] };
      if (/SELECT inputs, built_at FROM epg_guide_link_state/.test(sql)) return { rows: state.has(params[0]) ? [state.get(params[0])] : [] };
      if (/INSERT INTO epg_guide_link_state/.test(sql)) { state.set(params[0], { inputs: params[1], built_at: new Date(params[2]) }); return { rows: [] }; }
      throw new Error(`unexpected query: ${sql}`);
    },
  };
  return db;
}

test('the rebuild is skipped while its inputs are unchanged, and runs when they change', async () => {
  const db = stateDb();
  let builds = 0;
  const build = async () => { builds++; return { channels: 1 }; };
  const t = Date.parse('2026-11-02T20:00:00Z');
  await buildLinksIfChanged(db, 2, { build, now: t });
  assert.strictEqual(builds, 1, 'first build');
  assert.deepStrictEqual(await buildLinksIfChanged(db, 2, { build, now: t + 40 * 60e3 }), { skipped: true });
  assert.strictEqual(builds, 1, 'next sync, nothing changed: not rebuilt');

  db.accounts = 'acct-2';   // an account was saved
  await buildLinksIfChanged(db, 2, { build, now: t + 80 * 60e3 });
  assert.strictEqual(builds, 2, 'rebuilt after an account changed');

  db.lineup = 'lineup-2';   // a lineup source reloaded with different channels
  await buildLinksIfChanged(db, 2, { build, now: t + 120 * 60e3 });
  assert.strictEqual(builds, 3, 'rebuilt after the lineup changed');

  await buildLinksIfChanged(db, 2, { build, now: t + 120 * 60e3 + 7 * 3600e3 });
  assert.strictEqual(builds, 4, 'rebuilt anyway after 6 hours');
  await buildLinksIfChanged(db, 2, { build, now: t + 120 * 60e3 + 7 * 3600e3, force: true });
  assert.strictEqual(builds, 5, '--force rebuilds');
});

test('every account that carries a channel is written down, past the 60 links kept for it', async () => {
  const db = fakeDb([{ id: 'ESPN.us2', source_id: SRC, name: 'ESPN' }]);
  const feeds = Array.from({ length: 70 }, (_, i) => ({ source_id: 100 + i, channel_id: 'e', name: 'US: ESPN HD', tvg_id: null }));
  let carried;
  const { query } = db;
  db.query = async (sql, params) => {
    if (/FROM iptv_channels_search\s+WHERE ctid >=/.test(sql)) return { rows: params[2] === '(0,0)' ? feeds : [] };
    if (/epg_guide_account_feeds'\) AS t/.test(sql)) return { rows: [{ t: 'epg_guide_account_feeds' }] };
    if (/INSERT INTO epg_guide_account_feeds/.test(sql)) { carried = params; return { rows: [] }; }
    return query(sql, params);
  };
  await buildLinks(db, 1, { sourceIds: [SRC] });
  assert.equal(db.written.length, 60);
  assert.deepEqual(carried[1], feeds.map((f) => f.source_id));
  assert.deepEqual(JSON.parse(carried[2][69]), { [`${SRC}|ESPN.us2`]: ['e'] });
});
