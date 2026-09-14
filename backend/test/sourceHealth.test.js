/**
 * Tests for utils/sourceHealth.classifySourceHealth.
 *
 * This classifier decides what the VOD detail page tells the user about an
 * account before they press Play. Getting it wrong in either direction is a
 * real cost: calling a live account "expired" hides working content, and
 * calling a dead one healthy puts us back where we started — a bare
 * "Source not supported" from <video> after the request already failed.
 *
 * The precedence order is the part worth pinning down, because a single
 * account routinely trips several conditions at once (expired AND 12 failed
 * refreshes AND rate_limited).
 */
const { test } = require('node:test');
const assert = require('node:assert');

const { classifySourceHealth, expiryMs } = require('../utils/sourceHealth');

const NOW = Date.UTC(2026, 8, 13); // 2026-09-13
const DAY = 24 * 60 * 60 * 1000;
const unixSecs = (ms) => String(Math.floor(ms / 1000));

test('a healthy in-date account reports ok with no badge', () => {
  const h = classifySourceHealth({
    exp_date: unixSecs(NOW + 30 * DAY),
    last_refresh_status: 'success',
    failure_count: 0,
    account_status: 'Active'
  }, NOW);
  assert.strictEqual(h.status, 'ok');
  assert.strictEqual(h.label, null, 'ok must render no badge');
  assert.strictEqual(h.playable, true);
  assert.match(h.reason, /expires in 30 days/);
});

test('a past exp_date is expired and outranks every other signal', () => {
  const h = classifySourceHealth({
    exp_date: unixSecs(NOW - 5 * DAY),
    last_refresh_status: 'rate_limited',
    failure_count: 12,
    account_status: 'Active'
  }, NOW);
  assert.strictEqual(h.status, 'expired');
  assert.strictEqual(h.label, 'EXPIRED');
  assert.strictEqual(h.playable, false);
  assert.match(h.reason, /expired 5 days ago/);
});

test('rate_limited outranks failure_count — throttling is transient, the data is intact', () => {
  const h = classifySourceHealth({
    exp_date: unixSecs(NOW + 90 * DAY),
    last_refresh_status: 'rate_limited',
    failure_count: 9
  }, NOW);
  assert.strictEqual(h.status, 'throttled');
  assert.strictEqual(h.label, 'THROTTLED');
  assert.strictEqual(h.playable, false);
});

test('three or more consecutive failures is failing, and says how many', () => {
  const h = classifySourceHealth({ exp_date: null, failure_count: 4 }, NOW);
  assert.strictEqual(h.status, 'failing');
  assert.strictEqual(h.playable, false);
  assert.match(h.reason, /4 consecutive refresh failures/);
});

test('last_refresh_status=error is failing even with a zero failure count', () => {
  const h = classifySourceHealth({ last_refresh_status: 'error', failure_count: 0 }, NOW);
  assert.strictEqual(h.status, 'failing');
  assert.match(h.reason, /Last refresh failed/);
});

test('one or two failures is unstable but still playable', () => {
  const h = classifySourceHealth({ failure_count: 2 }, NOW);
  assert.strictEqual(h.status, 'unstable');
  assert.strictEqual(h.label, 'UNSTABLE');
  assert.strictEqual(h.playable, true);
});

test('a non-Active provider account_status surfaces verbatim as the badge', () => {
  const h = classifySourceHealth({ account_status: 'Banned' }, NOW);
  assert.strictEqual(h.status, 'unstable');
  assert.strictEqual(h.label, 'BANNED');
  assert.match(h.reason, /"Banned"/);
});

test('account_status variants that mean "fine" do not raise a badge', () => {
  for (const status of ['Active', 'active', 'OK', 'good']) {
    const h = classifySourceHealth({ account_status: status }, NOW);
    assert.strictEqual(h.status, 'ok', `${status} should be ok`);
    assert.strictEqual(h.label, null);
  }
});

test('source_-prefixed column aliases are read the same as bare ones', () => {
  // routes/vod.js aliases these to disambiguate from the movie's own columns.
  const h = classifySourceHealth({
    source_exp_date: unixSecs(NOW - DAY),
    source_last_refresh_status: 'success',
    source_failure_count: 0
  }, NOW);
  assert.strictEqual(h.status, 'expired');
});

test('junk exp_date means "no known expiry", never "expired in 1970"', () => {
  // Providers send '', '0', 'null' and the occasional ISO string. Reading any
  // of those as a date would mark most of the catalog dead.
  for (const junk of ['', '0', 'null', 'Unlimited', '2026-12-01', null, undefined]) {
    assert.strictEqual(expiryMs(junk), null, `${JSON.stringify(junk)} should have no expiry`);
    const h = classifySourceHealth({ exp_date: junk }, NOW);
    assert.strictEqual(h.status, 'ok', `${JSON.stringify(junk)} should not be expired`);
  }
});

test('an absurdly long exp_date is rejected, not parsed', () => {
  // Not cosmetic: the same rule is written as a regex in the SQL of
  // vodCatalogService and expiredSourceCleanup, where Postgres may evaluate
  // `exp_date::bigint` on a row before the regex filters it out. An unbounded
  // match therefore raises "value out of range for type bigint" and aborts
  // the catalog rebuild / weekly purge outright. Keep the JS and SQL bounds
  // identical so all three agree on what counts as a date.
  for (const tooLong of ['9999999999999', '99999999999999999999999']) {
    assert.strictEqual(expiryMs(tooLong), null, `${tooLong} must not parse`);
    assert.strictEqual(classifySourceHealth({ exp_date: tooLong }, NOW).status, 'ok');
  }
  // 12 digits is the boundary and must still work.
  assert.notStrictEqual(expiryMs('999999999999'), null, '12 digits must still parse');
});

test('an exp_date landing exactly on now counts as expired', () => {
  const h = classifySourceHealth({ exp_date: unixSecs(NOW) }, NOW);
  assert.strictEqual(h.status, 'expired');
});

test('a null source does not throw', () => {
  const h = classifySourceHealth(null, NOW);
  assert.strictEqual(h.status, 'unknown');
  assert.strictEqual(h.label, null);
});
