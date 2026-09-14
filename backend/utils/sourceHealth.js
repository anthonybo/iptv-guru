/**
 * sourceHealth — one definition of "is this IPTV account alive", shared by
 * every API that hands a source row to the UI.
 *
 * The VOD detail page used to show nothing but the container badge and an
 * `account_status` tag, so a title sitting on an expired or rate-limited
 * account looked identical to a healthy one right up until playback failed
 * with a bare "Source not supported". This classifier is what lets the UI
 * say *why* before the user clicks Play.
 *
 * Precedence mirrors the frontend's getAccountHealth/getSourceBucket
 * (frontend/src/pages/MyIPTVs/utils.js) so the same account never shows as
 * "expired" on one page and "failing" on another:
 *
 *   expired   → exp_date is in the past. Terminal; nothing will fix it but
 *               a new subscription.
 *   throttled → provider is rate-limiting us (transient Cloudflare 403 after
 *               a burst). Channels/VOD rows in the DB are intact.
 *   failing   → refreshes error out, or 3+ consecutive failures.
 *   unstable  → 1-2 failures, or the provider reports a non-Active status.
 *   ok        → nothing wrong that we know about.
 *
 * The frontend's version additionally consults a recent stream-test result,
 * which only exists on the My IPTV Sources page. Without one, the two agree.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * exp_date is TEXT holding unix *seconds* ("1789200000"). Providers also
 * send empty strings, "0", "null" and the occasional ISO date, so anything
 * that isn't a positive integer means "no known expiry" rather than "expired
 * in 1970" — guessing expired would hide a perfectly good account.
 */
function expiryMs(expDate) {
  if (expDate === null || expDate === undefined) return null;
  const raw = String(expDate).trim();
  // Bounded to 12 digits to match the SQL in vodCatalogService and
  // expiredSourceCleanup, where an unbounded match lets an over-long value
  // reach `::bigint` and raise "value out of range". Twelve digits of epoch
  // seconds reaches the year 33658.
  if (!/^[0-9]{1,12}$/.test(raw)) return null;
  const secs = Number(raw);
  if (!Number.isFinite(secs) || secs <= 0) return null;
  return secs * 1000;
}

function describeExpiry(ms, now) {
  const days = Math.round((ms - now) / DAY_MS);
  if (days === 0) return 'Subscription expires today';
  if (days > 0) return `Subscription expires in ${days} day${days === 1 ? '' : 's'}`;
  const ago = Math.abs(days);
  return `Subscription expired ${ago} day${ago === 1 ? '' : 's'} ago`;
}

/**
 * @param {object} source  Any row carrying exp_date / last_refresh_status /
 *                         failure_count / account_status. Column names may
 *                         also arrive `source_`-prefixed (the VOD detail
 *                         queries alias them that way), so both are read.
 * @returns {{status: string, label: string|null, reason: string, playable: boolean}}
 *          `label` is null for ok — the UI renders no badge in that case.
 */
function classifySourceHealth(source, now = Date.now()) {
  if (!source) return { status: 'unknown', label: null, reason: '', playable: true };

  const pick = (name) => (source[name] !== undefined ? source[name] : source[`source_${name}`]);
  const expMs = expiryMs(pick('exp_date'));
  const refreshStatus = String(pick('last_refresh_status') || '').toLowerCase();
  const failures = Number(pick('failure_count')) || 0;
  const accountStatus = String(pick('account_status') || '').trim();

  if (expMs !== null && expMs <= now) {
    return {
      status: 'expired',
      label: 'EXPIRED',
      reason: describeExpiry(expMs, now),
      playable: false
    };
  }

  if (refreshStatus === 'rate_limited') {
    return {
      status: 'throttled',
      label: 'THROTTLED',
      reason: 'Provider is rate-limiting this account — streams usually recover on their own',
      playable: false
    };
  }

  if (refreshStatus === 'error' || failures >= 3) {
    return {
      status: 'failing',
      label: 'FAILING',
      reason: failures >= 3
        ? `${failures} consecutive refresh failures`
        : 'Last refresh failed',
      playable: false
    };
  }

  if (failures > 0) {
    return {
      status: 'unstable',
      label: 'UNSTABLE',
      reason: `${failures} recent refresh failure${failures === 1 ? '' : 's'}`,
      playable: true
    };
  }

  if (accountStatus && !['active', 'ok', 'good'].includes(accountStatus.toLowerCase())) {
    return {
      status: 'unstable',
      label: accountStatus.toUpperCase(),
      reason: `Provider reports this account as "${accountStatus}"`,
      playable: true
    };
  }

  return {
    status: 'ok',
    label: null,
    reason: expMs !== null ? describeExpiry(expMs, now) : '',
    playable: true
  };
}

module.exports = { classifySourceHealth, expiryMs };
