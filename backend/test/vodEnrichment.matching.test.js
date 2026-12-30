/**
 * The enrichment worker links other accounts' copies of a matched title, and remembers
 * titles it could not match. Both ran by provider name; the link used a PREFIX
 * ("love%"), so "Love" (1972) took "Love Hard", "Love and Monsters", "Love Affair"...
 * and the catalog showed them as one title with the wrong film behind Play.
 *
 * Real Postgres (iptvguru_test, see scripts/test-db-setup.sh); skipped without it.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');
const { sameTitleKeys, linkSameTitle, markFailed, cleanProviderTitle } = require('../services/tmdbEnrichmentService')._test;

let available = false;
let userId;
let src;
const q = (sql, args) => pg.query(sql, args);
const it = (name, fn) => test(name, async (t) => { if (!available) return t.skip('no iptvguru_test database'); await fn(t); });

before(async () => {
  try {
    assert.strictEqual((await q('SELECT current_database() AS d')).rows[0].d, require('./helpers/testDb'));
    await q('SELECT enrich_failed_at FROM movie_streams LIMIT 0');
    available = true;
  } catch (e) {
    console.warn(`\n  SKIPPED: enrichment tests need iptvguru_test with migration 071 (${e.message}).\n`);
    return;
  }
  // A run killed before after() leaves its user, and its "Love" rows then get
  // linked too (linking is across every account, as it should be).
  // One at a time: six at once cascaded past the 30 s statement timeout.
  for (const { id } of (await q(`SELECT id FROM users WHERE username LIKE 'enrichtest-%@test'`)).rows) {
    await q('DELETE FROM users WHERE id = $1', [id]);
  }
  userId = (await q(`INSERT INTO users (email, password_hash, username) VALUES ($1, 'x', $1) RETURNING id`, [`enrichtest-${Date.now()}@test`])).rows[0].id;
  src = (await q(`INSERT INTO iptv_sources (user_id, name, type, url, username, password) VALUES ($1, 'e', 'xtream', 'http://t.invalid', 'e', 'p') RETURNING id`, [userId])).rows[0].id;
});
after(async () => {
  if (available && userId) await q('DELETE FROM users WHERE id = $1', [userId]);
  await pg.pool.end();
});

async function rows(names) {
  const ids = [];
  for (const [i, n] of names.entries()) {
    ids.push((await q(`INSERT INTO movie_streams (source_id, provider_stream_id, provider_name) VALUES ($1, $2, $3) RETURNING id`,
      [src, `${Date.now()}-${i}`, n])).rows[0].id);
  }
  return ids;
}
const linkedTo = async (id) => (await q('SELECT movie_id, enrich_failed_at FROM movie_streams WHERE id = $1', [id])).rows[0];

test('the same-title keys are the cleaned title, alone and with the year', () => {
  assert.deepStrictEqual(sameTitleKeys(cleanProviderTitle('Love (1972)'), 1972), ['love', 'love1972']);
  assert.deepStrictEqual(sameTitleKeys(cleanProviderTitle('Love Hard - 2021'), 2021), ['lovehard', 'lovehard2021']);
  assert.deepStrictEqual(sameTitleKeys('', 2021), []);
});

it('a matched title links only exact same-name copies, never longer titles', async () => {
  // Test database only: a canonical "Love" (1972) left by an earlier run would clash.
  await q(`DELETE FROM movies WHERE title = 'Love' AND year = 1972`);
  const canon = (await q(`INSERT INTO movies (title, year) VALUES ('Love', 1972) RETURNING id`)).rows[0].id;
  const [love, loveYear, loveHard, loveMonsters, loveAffair] =
    await rows(['Love', 'Love (1972)', 'Love Hard (2021)', 'Love and Monsters - 2020', 'Love Affair 1939']);
  const n = await linkSameTitle('movie_streams', 'movie_id', canon, sameTitleKeys('Love', 1972));
  assert.strictEqual(n, 2, 'only "Love" and "Love (1972)"');
  assert.strictEqual(Number((await linkedTo(love)).movie_id), Number(canon));
  assert.strictEqual(Number((await linkedTo(loveYear)).movie_id), Number(canon));
  for (const other of [loveHard, loveMonsters, loveAffair]) {
    assert.strictEqual((await linkedTo(other)).movie_id, null, 'a different film stays unmatched');
  }
});

it('a failed match is remembered on the row and its exact same-name copies only', async () => {
  const [a, b, c] = await rows(['Obscure Thing (2019)', 'Obscure Thing 2019', 'Obscure Thing Returns (2021)']);
  await markFailed('movie_streams', 'movie_id', a, sameTitleKeys('Obscure Thing', 2019));
  assert.ok((await linkedTo(a)).enrich_failed_at);
  assert.ok((await linkedTo(b)).enrich_failed_at, 'same name, same year: skipped too');
  assert.strictEqual((await linkedTo(c)).enrich_failed_at, null, 'a different title is still tried');
});
