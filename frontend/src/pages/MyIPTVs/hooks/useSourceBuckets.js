import React, { useMemo } from 'react';
import { groupSourcesByDomain, getRefreshHostKey, getSourceBucket, daysUntilExp } from '../utils';

const THROTTLE_COOLDOWN_MS = 10 * 60 * 1000;
// Wall-clock estimate for a refresh. The loop runs every host bucket in
// parallel (Promise.all over sourcesByHost) and serialises within a host, so
// the critical path is the busiest host, not the total source count.
const PER_SOURCE_SEC = { all: 300, channels: 20, movies: 120, series: 120 };

// Everything derived from the source list + test results + the active tab:
// bucket counts, what the tab shows, throttle hold, refresh estimate.
export function useSourceBuckets({ sources, testResults, activeTab }) {
  // Re-rank Top accounts when an account is added or removed, or a test lands.
  const topAccountsKey = useMemo(() => {
    const done = Object.values(testResults).filter((r) => r && r.testedAt);
    return `${sources.length}:${done.length}:${Math.max(0, ...done.map((r) => r.testedAt))}`;
  }, [sources.length, testResults]);

  // Bucket from DURABLE state only — deliberately ignoring the transient
  // `sourceRefreshStatus`. Passing it would flip every row to 'loading' mid
  // refresh and make sources jump between tabs while the user is reading them.
  const bucketOf = React.useCallback(
    (s) => getSourceBucket(s, testResults[s.id]),
    [testResults]
  );

  const tabCounts = useMemo(() => {
    const c = { all: sources.length, working: 0, failing: 0, expired: 0, throttled: 0 };
    sources.forEach((s) => { c[bucketOf(s)] += 1; });
    return c;
  }, [sources, bucketOf]);

  const visibleSources = useMemo(
    () => (activeTab === 'all' ? sources : sources.filter((s) => bucketOf(s) === activeTab)),
    [sources, activeTab, bucketOf]
  );

  // Throttling is per host and clears on its own. Retrying inside the window
  // extends the block, so the refresh bank is held shut until the oldest
  // attempt ages out rather than letting the user make it worse.
  const expiringSoonCount = useMemo(
    () => sources.filter((s) => {
      const d = daysUntilExp(s.exp_date);
      return d !== null && d >= 0 && d <= 14;
    }).length,
    [sources]
  );

  const throttleReadyInMs = useMemo(() => {
    const waits = sources
      .filter((s) => s.last_refresh_status === 'rate_limited' && s.last_refresh_attempt)
      .map((s) => new Date(s.last_refresh_attempt).getTime() + THROTTLE_COOLDOWN_MS - Date.now())
      .filter((ms) => ms > 0);
    return waits.length ? Math.max(...waits) : 0;
  }, [sources]);

  // Hoisted so BOTH the header bank and the per-host "Refresh all" buttons
  // honour the same hold. Disabling only the header would leave the cooldown
  // trivially bypassable from any domain card.
  const throttleHeld = activeTab === 'throttled' && throttleReadyInMs > 0;

  const domainGroups = useMemo(() => groupSourcesByDomain(visibleSources), [visibleSources]);

  const estimateSeconds = React.useCallback((mode) => {
    if (visibleSources.length === 0) return 0;
    const byHost = {};
    visibleSources.forEach((s) => {
      const k = getRefreshHostKey(s);
      byHost[k] = (byHost[k] || 0) + 1;
    });
    const longestQueue = Math.max(...Object.values(byHost));
    return longestQueue * (PER_SOURCE_SEC[mode] ?? 0);
  }, [visibleSources]);

  return {
    topAccountsKey,
    bucketOf,
    tabCounts,
    visibleSources,
    expiringSoonCount,
    throttleReadyInMs,
    throttleHeld,
    domainGroups,
    estimateSeconds,
  };
}

export default useSourceBuckets;
