/**
 * saveYield.channelGate: what the guide-links rebuild waits on between reads.
 * No database: a fake answers the two questions the gate asks (is a save
 * running, how many of the user's accounts are queued for the channel search).
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { channelGate } = require('../workers/saveYield');

/** saves: answers for successive SAVE_LOCK checks; queued: for queue counts; then idle. */
function fakeDb({ saves = [], queued = [], table = true } = {}) {
  const asked = { saves: 0, queue: 0 };
  return {
    asked,
    query: async (sql) => {
      if (/FROM pg_locks/.test(sql)) { asked.saves++; return { rows: [{ busy: Boolean(saves.shift()) }] }; }
      if (/to_regclass\('channel_search_pending'\)/.test(sql)) return { rows: [{ present: table }] };
      if (/FROM channel_search_pending/.test(sql)) { asked.queue++; return { rows: [{ count: queued.shift() || 0, last: new Date() }] }; }
      throw new Error(`unexpected query: ${sql}`);
    }
  };
}

test('waits while a save runs, then while the user\'s accounts are queued, as one pause', async () => {
  const db = fakeDb({ saves: [true, true, true], queued: [2, 1] });
  const said = [];
  const g = channelGate(db, 5, { pollMs: 10, onPause: (why) => said.push(why), onResume: () => said.push('resumed') });
  const ms = await g.wait();
  assert.deepStrictEqual(said, ['saves', 'saves', 'saves', 'queue', 'queue', 'resumed']);
  assert.ok(g.stats.savesMs >= 25 && g.stats.queueMs >= 15, JSON.stringify(g.stats));
  assert.ok(ms >= g.stats.savesMs + g.stats.queueMs - 1);
  assert.strictEqual(g.stats.pauses, 1);
  assert.strictEqual(await g.wait(), 0, 'nothing running: no wait');
  assert.strictEqual(g.stats.pauses, 1);
});

test('gives up on a stuck save after its bound, says so once, and does not wait for saves again', async () => {
  const db = fakeDb({ saves: Array(1000).fill(true) });
  const gaveUp = [];
  const g = channelGate(db, 5, { pollMs: 10, maxSaveWaitMs: 50, onGiveUp: (why, ms) => gaveUp.push([why, ms >= 50]) });
  await g.wait();
  assert.deepStrictEqual(gaveUp, [['saves', true]]);
  const asked = db.asked.saves;
  assert.strictEqual(await g.wait(), 0, 'no second wait for the same stuck save');
  assert.strictEqual(db.asked.saves, asked, 'and no more checks for it');
  assert.deepStrictEqual(g.stats.gaveUp, ['saves']);
});

test('gives up on a queue that never empties after maxQueueWaitMs (30 min by default)', async () => {
  const db = fakeDb({ queued: Array(1000).fill(1) });
  const gaveUp = [];
  const g = channelGate(db, 5, { pollMs: 10, maxQueueWaitMs: 40, onGiveUp: (why) => gaveUp.push(why) });
  const ms = await g.wait();
  assert.ok(ms >= 40 && ms < 1000, String(ms));
  assert.deepStrictEqual(gaveUp, ['queue']);
  assert.strictEqual(await g.wait(), 0);
});

test('before migration 074 (no queue table) only saves are waited for', async () => {
  const db = fakeDb({ table: false });
  const g = channelGate(db, 5, { pollMs: 10 });
  assert.strictEqual(await g.wait(), 0);
  assert.strictEqual(db.asked.queue, 0);
});
