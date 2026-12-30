/**
 * postgresService.withHeavyWork: one disk-heavy job at a time, across processes.
 * On 2026-10-29 catalog rebuilds, EPG parsing, the pre-warm, enrichment and a cache
 * warmer ran at once on a swapping laptop, and everything crawled.
 * Uses a real Postgres advisory lock (iptvguru_test; skipped without it).
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');

let available = false;
before(async () => { try { await pg.query('SELECT 1'); available = true; } catch (e) { console.warn(`\n  SKIPPED: ${e.message}\n`); } });
after(async () => { await pg.pool.end(); });
const it = (name, fn) => test(name, async (t) => { if (!available) return t.skip('no iptvguru_test database'); await fn(t); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

it('heavy jobs never overlap; a waiting job runs after the current one', async () => {
  const log = [];
  const job = (name, ms) => async () => { log.push(`${name} start`); await sleep(ms); log.push(`${name} end`); return name; };
  const a = pg.withHeavyWork('a', job('a', 1500));
  await sleep(200);
  const b = pg.withHeavyWork('b', job('b', 100)); // waits (polls every 5 s)
  assert.deepStrictEqual(await a, { result: 'a' });
  assert.deepStrictEqual(await b, { result: 'b' });
  assert.deepStrictEqual(log, ['a start', 'a end', 'b start', 'b end']);
});

it('a periodic job skips its turn while a heavy job runs, and the lock is released after', async () => {
  let ran = false;
  const a = pg.withHeavyWork('a', () => sleep(800));
  await sleep(200);
  const skipped = await pg.withHeavyWork('tick', async () => { ran = true; }, { wait: false });
  assert.deepStrictEqual(skipped, { skipped: true });
  assert.strictEqual(ran, false);
  await a;
  const after = await pg.withHeavyWork('tick', async () => 'ok', { wait: false });
  assert.deepStrictEqual(after, { result: 'ok' }, 'free again once the heavy job ends');
});

it('a job that throws still releases the lock', async () => {
  await assert.rejects(pg.withHeavyWork('boom', async () => { throw new Error('boom'); }), /boom/);
  assert.deepStrictEqual(await pg.withHeavyWork('next', async () => 1, { wait: false }), { result: 1 });
});
