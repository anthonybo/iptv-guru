/** The dashboard (services/dashboard): what state an account is in, what the numbers count, and whose they are. */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb'); // never the live database
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const H = require('./helpers/streamHarness');

H.stub('services/storage', { view: async () => { throw Object.assign(new Error('Only the owner'), { status: 403 }); } });
const pg = require('../services/postgresService');
const metrics = require('../services/metricsService');
const dashboard = require('../services/dashboard');
const { stateOf } = require('../services/dashboard/accounts');

const ME = 995501, OTHER = 995502, DAY = 86400;
const secs = Math.floor(Date.now() / 1000);
const cleanup = async () => {
  await pg.query('DELETE FROM iptv_sources WHERE user_id = ANY($1)', [[ME, OTHER]]);
  await pg.query("DELETE FROM live_events WHERE event_id LIKE 'zzdash%'");
  await pg.query('DELETE FROM source_stream_tests WHERE source_id BETWEEN 995500 AND 995520');
  await pg.query('DELETE FROM users WHERE id = ANY($1)', [[ME, OTHER]]);
};
const account = async (id, user, { ends = null, test: t = null, status = 'success', name = null, url = 'http://zed.invalid:8080/x' }) => {
  await pg.query("INSERT INTO iptv_sources (id, user_id, session_id, name, nickname, type, url, username, password, exp_date, last_refresh_status) VALUES ($1, $2, 'd', 'a', $3, 'xtream', $4, $7, 'secretpass', $5, $6)", [id, user, name, url, ends && String(ends), status, `secretuser${id}`]);
  if (t) await pg.query("INSERT INTO source_stream_tests (source_id, passed, tested, results, origin, tested_at) VALUES ($1, $2, $3, '[]', 'test', now())", [id, ...t]);
};
const game = (id, { canonical = null, start = "now() + interval '2 hours'", live = false, status = 'STATUS_SCHEDULED', art = null, on = null, end = "now() + interval '5 hours'" }) => pg.query(`
  INSERT INTO live_events (event_id, event_name, sport_type, league_name, home_team, away_team, event_start, event_end, source, canonical_id, is_live, status_type, team_art, broadcasts)
  VALUES ($1, 'B at A', 'Hockey', 'NHL', 'A', 'B', ${start}, ${end}, 'test', $2, $3, $4, $5, $6)`, [`zzdash${id}`, canonical, live, status, art, on]);

before(async () => {
  await cleanup();
  for (const id of [ME, OTHER]) await pg.query('INSERT INTO users (id, username, email, password_hash) VALUES ($1, $2, $3, $4)', [id, `d${id}`, `d${id}@x.invalid`, 'x']);
  await account(995501, ME, { ends: secs + 90 * DAY, test: [5, 5] });
  await account(995502, ME, { ends: secs + 3 * DAY, test: [2, 5], name: 'Den' });
  await account(995503, ME, { test: [0, 5], status: 'error' });
  await account(995504, ME, { ends: secs - DAY, test: [5, 5], status: 'error' });
  await account(995505, ME, { ends: secs + 20 * DAY });
  await account(995506, OTHER, { ends: secs - DAY });
  await game('1', { canonical: 'zzdashc', on: ['ESPN'] });
  await game('2', { canonical: 'zzdashc', art: { home: { abbr: 'AAA', logo: 'https://x.invalid/a.png' } } });
  await game('3', { live: true, status: 'STATUS_IN_PROGRESS', start: "now() - interval '1 hour'" });
  await game('4', { live: true, status: 'STATUS_FULL_TIME', start: "now() - interval '3 hours'" });
});
after(async () => { await cleanup(); setTimeout(() => process.exit(process.exitCode || 0), 100).unref(); });

test('one state each: an ended account is over whatever its test said', () => {
  const now = 1000;
  assert.deepEqual([{ ends: 999, tested: 5, passed: 5 }, { ends: null, tested: 0, passed: 0 }, { ends: 2000, tested: 5, passed: 0 }, { ends: 2000, tested: 5, passed: 4 }, { ends: null, tested: 5, passed: 5 }].map((a) => stateOf(a, now)),
    ['over', 'none', 'bad', 'part', 'good']);
});

test('the page counts my accounts, and the first to end', async () => {
  const { accounts: a, storage } = await dashboard.view(ME);
  assert.deepEqual([a.total, a.states], [5, { good: 1, part: 1, bad: 1, over: 1, none: 1 }]);
  assert.deepEqual([a.soon, a.month, a.first.name, a.refused], [1, 2, 'Den', 1], 'one that ended is not also one to look at');
  assert.deepEqual([a.weeks.length, a.weeks[0], a.weeks[2], a.weeks[12]], [13, 1, 1, 1]);
  assert.equal(storage, null, 'a part this login may not see is left out; the rest comes');
});

test('one game from two listings is one row; a finished one is not on now', async () => {
  const games = (await dashboard.view(ME)).games.filter((g) => g.id.startsWith('zzdash'));
  assert.equal(games.length, 3);
  const both = games.find((g) => g.at > Date.now());
  assert.deepEqual([both.on, both.home.short], ['ESPN', 'AAA']);
  assert.deepEqual(games.filter((g) => g.live).map((g) => g.id), ['zzdash3']);
  assert.equal(games.find((g) => g.id === 'zzdash4').over, true);
});

test('what plays now says which account, and never a login or an address', async () => {
  metrics.trackStreamStart('resilient_session_1', { channel: 'News', channelId: 'xtream_1', sourceId: 995502, type: 'ffmpeg' });
  metrics.trackBandwidth('resilient_session_1', 1e6);
  const now = await dashboard.now(ME);
  assert.deepEqual(now.playing.map((p) => [p.name, p.from, p.bytes, p.mbps]), [['News', 'Den', 1e6, 8]]);
  metrics.trackStreamEnd('resilient_session_1');
  const all = JSON.stringify([now, await dashboard.view(ME), await dashboard.accounts(ME)]);
  assert.doesNotMatch(all, /secretuser|secretpass|resilient_session/);
  assert.equal((await dashboard.accounts(ME)).length, 5);
  assert.equal((await dashboard.accounts(OTHER)).length, 1);
});

test('pages opened together share one reading', async (t) => {
  dashboard.forget();
  const spy = t.mock.method(pg, 'query', pg.query);
  await Promise.all([dashboard.view(ME), dashboard.view(ME)]);
  assert.equal(spy.mock.calls.filter((c) => /FROM iptv_sources i LEFT JOIN/.test(c.arguments[0])).length, 1);
});
