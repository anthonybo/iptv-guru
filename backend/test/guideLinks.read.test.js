/**
 * guideLinks.readFeeds reads iptv_channels_search a few blocks at a time and
 * holds nothing between reads, so an account saved while it waits can move
 * rows under it. No database: a fake table answers the block-range reads, so
 * where a moved row lands is chosen here rather than by Postgres' free space.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { readFeeds } = require('../workers/guideLinks');

/** blocks: block number → rows in it. Its size is the highest block + 1, read fresh each time. */
function fakeTable(blocks) {
  const reads = [];
  const db = {
    reads,
    query: async (sql, params) => {
      if (/pg_relation_size\('iptv_channels_search'\)/.test(sql)) return { rows: [{ n: Math.max(-1, ...Object.keys(blocks).map(Number)) + 1 }] };
      if (/FROM iptv_channels_search\s+WHERE ctid >=/.test(sql)) {
        const [from, to] = [params[2], params[3]].map((t) => Number(/^\((\d+),0\)$/.exec(t)[1]));
        reads.push([from, to]);
        const rows = [];
        for (let b = from; b < to; b++) rows.push(...(blocks[b] || []));
        if (db.afterRead) { const f = db.afterRead; db.afterRead = null; f(); }
        return { rows: rows.map((r) => ({ ...r })) };
      }
      throw new Error(`unexpected query: ${sql}`);
    }
  };
  return db;
}
const feed = (channel_id, name) => ({ source_id: 1, channel_id, name, tvg_id: '' });

test('a feed rewritten while the read waited is read once, as it is now, in its first place', async () => {
  const blocks = { 0: [feed('a', 'US| ESPN HD')], 1: [feed('b', 'US| CNN')], 2: [feed('c', 'US| HBO')] };
  const db = fakeTable(blocks);
  db.afterRead = () => {   // a save rewrites "a": the old copy is gone, the new one lands further on
    blocks[0] = [];
    blocks[2].push(feed('a', 'US| ESPN HD (renamed)'));
  };
  const feeds = await readFeeds(db, 7, { pause: async () => {}, readBlocks: 1 });
  assert.deepStrictEqual(feeds.map((f) => `${f.channel_id}:${f.name}`), ['a:US| ESPN HD (renamed)', 'b:US| CNN', 'c:US| HBO']);
});

test('rows added past the end while the read waited are read too', async () => {
  const blocks = { 0: [feed('a', 'US| ESPN HD')], 1: [feed('b', 'US| CNN')] };
  const db = fakeTable(blocks);
  db.afterRead = () => { blocks[2] = [feed('n1', 'US| NEW 1')]; blocks[3] = [feed('n2', 'US| NEW 2')]; };
  const feeds = await readFeeds(db, 7, { pause: async () => {}, readBlocks: 1 });
  assert.deepStrictEqual(feeds.map((f) => f.channel_id), ['a', 'b', 'n1', 'n2']);
  assert.deepStrictEqual(db.reads, [[0, 1], [1, 2], [2, 3], [3, 4]]);
});

test('pauses between reads, not before the first or after the last', async () => {
  const db = fakeTable({ 0: [feed('a', 'x')], 1: [], 2: [feed('c', 'z')] });
  const order = [];
  const pause = async () => { order.push('pause'); };
  const read = db.query;
  db.query = async (sql, params) => { if (/ctid >=/.test(sql)) order.push('read'); return read(sql, params); };
  await readFeeds(db, 7, { pause, readBlocks: 1 });
  assert.deepStrictEqual(order, ['read', 'pause', 'read', 'pause', 'read']);
});
