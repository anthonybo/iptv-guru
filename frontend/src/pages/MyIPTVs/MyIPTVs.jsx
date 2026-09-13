import React, { useState, useEffect, useMemo } from 'react';
import iptvSourcesService from '../../services/iptvSourcesService';
import StreamDiagnosticsModal from '../../components/StreamDiagnosticsModal';
import DomainSection from './DomainSection';
import SortMenu from './SortMenu';
import { useTestResults } from './useTestResults';
import { useAppContext } from '../../contexts/AppContext';
import { groupSourcesByDomain, getRefreshHostKey, getSourceBucket, getAccountLabel, daysUntilExp, SORT_OPTIONS, DEFAULT_SORT_KEY } from './utils';
import SourceFilterTabs from './SourceFilterTabs';
import BulkDeleteModal from './BulkDeleteModal';
import {
  startTestRun, recordTestResult, finishTestRun, abortTestRun, setTestCancelHandler, getTestRun, markTestStarted, clearTestResult, setTestResumeHandler, openTestDrawer,
} from '../../services/testRunStore';
import { showToast } from '../../components/Toast';

/**
 * Forwards local notification state to the global ToastContainer so
 * all status feedback in the app uses the same broadcast-monitor
 * chyron treatment instead of two separate inline implementations.
 * Each notification object triggers one showToast(...) call; the
 * onConsumed callback resets the local state so the next notification
 * (potentially identical content) fires again cleanly.
 *
 * Duration mapping: warnings/errors stay 5s, info 4s, success 3s —
 * matches the legacy inline behaviour callers expect.
 */
function NotificationBridge({ notification, onConsumed }) {
  React.useEffect(() => {
    if (!notification) return;
    const durationMs =
      notification.type === 'error' ? 6000
      : notification.type === 'warning' ? 5000
      : notification.type === 'info' ? 4000
      : 3000;
    showToast(
      notification.message,
      notification.type,
      durationMs,
      notification.action || null
    );
    onConsumed();
    // We want this to refire whenever a new notification object lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notification]);
  return null;
}

/**
 * My IPTVs management page.
 *
 * The Add-IPTV-Source modal used to live inside this component. It got
 * lifted to AppLayout so a bulk-add can be minimized and survive page
 * navigation. We now refresh our local `sources` list whenever the
 * global `sourceListRevision` counter bumps (incremented by the modal
 * when a source is added / a bulk batch finishes).
 */
const MyIPTVs = ({
  onViewChannels: onViewChannelsProp,
}) => {
  const { sourceListRevision, bumpSourceListRevision, setShowAddModal } = useAppContext();
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notification, setNotification] = useState(null);
  const [isRefreshingAll, setIsRefreshingAll] = useState(false);
  const [refreshProgress, setRefreshProgress] = useState({ current: 0, total: 0 });
  const [sourceRefreshStatus, setSourceRefreshStatus] = useState({}); // Track status per source: { sourceId: 'loading' | 'success' | 'error' }
  // Which scope is being refreshed right now — null when idle, otherwise
  // one of 'all' | 'channels' | 'movies' | 'series'. Drives the active
  // cell's visual state in the segmented refresh group.
  const [refreshingMode, setRefreshingMode] = useState(null);
  const [refreshSummary, setRefreshSummary] = useState(null); // { successCount, failCount, duration }
  const [diagnosticsModal, setDiagnosticsModal] = useState({ isOpen: false, diagnostics: null, sourceName: '' });

  // Sort state — global default + per-domain overrides. Persisted to
  // localStorage so the user's preference survives reloads. Effective
  // sort key for a domain card = override OR global default.
  const SORT_STORAGE_KEY = 'myiptvs.sortPrefs.v1';
  // Which health bucket the list is filtered to. Not persisted: the page
  // should open showing everything, and the summary banner is what routes the
  // user to Failing after a refresh.
  const [activeTab, setActiveTab] = useState('all');

  const [globalSortKey, setGlobalSortKey] = useState(DEFAULT_SORT_KEY);
  const [domainSortKeys, setDomainSortKeys] = useState({}); // { [domainKey]: sortKey }

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SORT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.global && SORT_OPTIONS[parsed.global]) {
        setGlobalSortKey(parsed.global);
      }
      if (parsed?.byDomain && typeof parsed.byDomain === 'object') {
        // Drop any keys that no longer exist in SORT_OPTIONS so a stale
        // pref from an older version doesn't poison the resolver.
        const cleaned = {};
        for (const [k, v] of Object.entries(parsed.byDomain)) {
          if (SORT_OPTIONS[v]) cleaned[k] = v;
        }
        setDomainSortKeys(cleaned);
      }
    } catch {
      // Corrupt blob — leave defaults.
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        SORT_STORAGE_KEY,
        JSON.stringify({ global: globalSortKey, byDomain: domainSortKeys })
      );
    } catch {
      // Quota / serialization issues — non-fatal.
    }
  }, [globalSortKey, domainSortKeys]);

  // Effective sort key for a given domain (override OR global default).
  const sortKeyForDomain = (domainKey) =>
    domainSortKeys[domainKey] || globalSortKey;

  const setSortForDomain = (domainKey, sortKey) => {
    setDomainSortKeys((prev) => {
      const next = { ...prev };
      if (!sortKey || sortKey === '__inherit__') {
        delete next[domainKey];
      } else {
        next[domainKey] = sortKey;
      }
      return next;
    });
  };

  const resetAllDomainSortOverrides = () => setDomainSortKeys({});

  // Persisted stream-test results keyed by source id. Survives navigation +
  // page refresh via localStorage so runs are still visible when the user
  // comes back to this page.
  const {
    results: testResults,
    setResult: setTestResult,
    setPendingResult: setPendingTestResult,
    removeResults: removeTestResults,
  } = useTestResults();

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

  const THROTTLE_COOLDOWN_MS = 10 * 60 * 1000;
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

  const formatWait = (ms) => {
    const mins = Math.ceil(ms / 60000);
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  };

  const domainGroups = useMemo(() => groupSourcesByDomain(visibleSources), [visibleSources]);

  // ── Bucket-wide actions ─────────────────────────────────────────────
  // Both operate on exactly what the active tab is showing, so the tab is the
  // scope for testing and deleting as well as refreshing.
  // Wall-clock estimate for a refresh. The loop runs every host bucket in
  // parallel (Promise.all over sourcesByHost) and serialises within a host, so
  // the critical path is the busiest host, not the total source count.
  const PER_SOURCE_SEC = { all: 300, channels: 20, movies: 120, series: 120 };
  const [hoveredMode, setHoveredMode] = useState(null);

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

  const formatDuration = (sec) => {
    if (sec < 60) return `${Math.max(1, Math.round(sec))}s`;
    const mins = Math.round(sec / 60);
    if (mins < 60) return `~${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `~${h}h ${m}m` : `~${h}h`;
  };

  // Ref rather than state: handleTestStreams reads this from inside async
  // callbacks that closed over an earlier render, where the state value would
  // still be false and the toasts would fire anyway.
  const bulkTestingRef = React.useRef(false);
  const bulkCancelRef = React.useRef(false);
  // One tooling message per run, not one per source.
  const toolingWarnedRef = React.useRef(false);
  const testAbortRef = React.useRef(null);
  const [bulkTesting, setBulkTesting] = useState(false);
  const [bulkDelete, setBulkDelete] = useState(null); // { sources, groups } | null
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteProgress, setBulkDeleteProgress] = useState({ done: 0, total: 0 });
  const [bulkDeleteStartedAt, setBulkDeleteStartedAt] = useState(null);
  const [bulkDeleteElapsedMs, setBulkDeleteElapsedMs] = useState(0);

  useEffect(() => {
    if (!bulkDeleteStartedAt) return undefined;
    const id = setInterval(() => setBulkDeleteElapsedMs(Date.now() - bulkDeleteStartedAt), 250);
    return () => clearInterval(id);
  }, [bulkDeleteStartedAt]);

  // Same worker-pool shape and concurrency DomainSection uses for its per-host
  // Test all, so a bucket-wide run doesn't hit providers any harder than the
  // per-host button the user already has.
  const MAX_TEST_CONCURRENT = 2;


  const cancelBulkTest = () => { bulkCancelRef.current = true; };

  // `explicitTargets` lets a resumed run re-test only what a reload interrupted,
  // while a normal click tests whatever the active tab is showing.
  const handleTestVisible = async (explicitTargets = null, scopeLabel = null) => {
    const targets = explicitTargets && explicitTargets.length
      ? explicitTargets
      : [...visibleSources];
    if (bulkTesting || targets.length === 0) return;
    bulkTestingRef.current = true;   // silences the per-source toasts
    bulkCancelRef.current = false;
    toolingWarnedRef.current = false;
    setBulkTesting(true);
    removeTestResults(targets.map((s) => s.id));

    // Hand the run to the app-wide store: the drawer renders it, and Stop in
    // the drawer calls back into this loop's cancel flag.
    const bucketBefore = new Map(targets.map((s) => [s.id, bucketOf(s)]));
    // Abort in-flight requests too, not just the queue — otherwise Stop waits
    // out the current source (up to ~35s) and reads as a dead button.
    const ac = new AbortController();
    testAbortRef.current = ac;
    setTestCancelHandler(() => {
      bulkCancelRef.current = true;
      try { ac.abort(); } catch (e) { /* already aborted */ }
    });
    startTestRun({
      scope: scopeLabel || activeTab,
      sources: targets.map((s) => ({
        id: s.id,
        // Same label the table rows show (MAC / username), so a row in the
        // drawer is recognisable as the row on the page. The bare host was
        // redundant with the line underneath it.
        label: getAccountLabel(s) || s.nickname || s.name || '—',
        host: (s.url || '').replace(/^https?:\/\//, '').split('/')[0] || '—',
      })),
    });

    const queue = [...targets];
    const workers = Array.from({ length: Math.min(MAX_TEST_CONCURRENT, queue.length) }, async () => {
      while (queue.length > 0) {
        if (bulkCancelRef.current) return;
        const next = queue.shift();
        if (!next) continue;
        markTestStarted(next.id);
        try { await handleTestStreams(next.id, ac.signal); } catch (e) { /* the row's chip carries the failure */ }
      }
    });
    await Promise.all(workers);

    bulkTestingRef.current = false;
    setBulkTesting(false);
    setTestCancelHandler(null);
    testAbortRef.current = null;

    // "Moved to Working" is the outcome the user is actually after, so count it
    // rather than leaving them to diff two tab numbers. Read the verdicts back
    // from the store: React state for testResults may not have flushed yet.
    const finalResults = getTestRun().results || {};
    // Break it down: "1 moved to Working" next to "Passed 0" reads like a bug.
    // It was the partial that moved — say so.
    const movedToWorking = targets.reduce((acc, src) => {
      const was = bucketBefore.get(src.id);
      const st = finalResults[src.id]?.status;
      if (was !== 'failing') return acc;
      if (st === 'passed') acc.passed += 1;
      else if (st === 'partial') acc.partial += 1;
      return acc;
    }, { passed: 0, partial: 0 });
    finishTestRun({ cancelled: bulkCancelRef.current, movedToWorking });
  };

  // Latest sources without re-registering the handler: the effect below must
  // run ONCE. With no dependency array its cleanup nulled the handler on every
  // render, and the drawer — a sibling component — could read
  // canResumeTestRun() during that gap and decide there was nothing to resume.
  const sourcesRef = React.useRef(sources);
  useEffect(() => { sourcesRef.current = sources; }, [sources]);

  // Offered by the drawer after a reload or a Stop left sources untested.
  // Re-tests only those; everything already collected stands.
  useEffect(() => {
    setTestResumeHandler((pendingIds) => {
      const byId = new Map(sourcesRef.current.map((s) => [s.id, s]));
      const targets = pendingIds.map((id) => byId.get(id)).filter(Boolean);
      if (targets.length) {
        openTestDrawer();
        handleTestVisible(targets, getTestRun().scope || 'resumed');
      }
    });
    return () => setTestResumeHandler(null);
  }, []);

  const handleBulkDeleteConfirmed = async () => {
    if (!bulkDelete || bulkDeleting) return;
    const targets = bulkDelete.sources;
    setBulkDeleting(true);
    setBulkDeleteProgress({ done: 0, total: targets.length });
    setBulkDeleteStartedAt(Date.now());
    setBulkDeleteElapsedMs(0);
    // Serial: the DELETE cascades into the media library and firing 40 of them
    // at once is how the row-lock contention on movie_streams turns a minute
    // into a stall.
    for (const src of targets) {
      try { await handleDelete(src.id); } catch (e) { /* handleDelete notifies */ }
      setBulkDeleteProgress((p) => ({ ...p, done: p.done + 1 }));
    }
    setBulkDeleting(false);
    setBulkDeleteStartedAt(null);
    setBulkDeleteElapsedMs(0);
    setBulkDelete(null);
    setNotification({ type: 'success', message: `Deleted ${targets.length} sources` });
    setTimeout(() => setNotification(null), 4000);
  };

  // Load sources on mount + whenever the global AddSourceModal bumps
  // the revision counter (a new single-source add, or each bulk-added
  // source completing). This is how source-list updates flow from the
  // global modal into this page now that the modal no longer renders
  // here.
  useEffect(() => {
    loadSources();
  }, [sourceListRevision]);

  const loadSources = async () => {
    try {
      // Only flash the "Loading sources…" spinner when we have NOTHING
      // to show yet. On a re-fetch (after a source was added in the
      // global modal, after a refresh-all, etc.) we already have the
      // current list rendered and can update in place — toggling
      // loading=true would otherwise collapse every domain card to a
      // big centered spinner mid-flow, hiding the user's expanded
      // panels, scroll position, and any per-row status badges that
      // just landed.
      const isInitialLoad = sources.length === 0;
      if (isInitialLoad) setLoading(true);
      setError(null);
      const data = await iptvSourcesService.getUserSources();
      setSources(data);
    } catch (err) {
      console.error('Error loading sources:', err);
      setError('Failed to load IPTV sources');
    } finally {
      setLoading(false);
    }
  };

  const handleEditNickname = async (sourceId, nickname) => {
    try {
      await iptvSourcesService.updateSourceNickname(sourceId, nickname);
      // Update local state
      setSources(prev => prev.map(s => s.id === sourceId ? { ...s, nickname } : s));
      bumpSourceListRevision();
      setNotification({
        type: 'success',
        message: 'Nickname updated successfully'
      });
      setTimeout(() => setNotification(null), 3000);
    } catch (err) {
      console.error('Error updating nickname:', err);
      setNotification({
        type: 'error',
        message: 'Failed to update nickname'
      });
      setTimeout(() => setNotification(null), 5000);
    }
  };

  // Second line of defence against duplicate deletes — the row's own
  // isDeleting flag is the primary lock, but if React batches an
  // event burst weirdly, this ref-backed Set keeps a per-source
  // in-flight marker so the same DELETE can't go out 6 times in the
  // same second (which is what the backend logs caught when the
  // button had no in-flight feedback).
  const deletingRef = React.useRef(new Set());

  const handleDelete = async (sourceId) => {
    if (deletingRef.current.has(sourceId)) return;
    deletingRef.current.add(sourceId);
    try {
      await iptvSourcesService.deleteSource(sourceId);
      // Remove from local state
      setSources(prev => prev.filter(s => s.id !== sourceId));
      // Drop any persisted test result for this source so it doesn't linger.
      removeTestResults([sourceId]);
      bumpSourceListRevision();
      setNotification({
        type: 'success',
        message: 'Source deleted successfully'
      });
      setTimeout(() => setNotification(null), 3000);
    } catch (err) {
      console.error('Error deleting source:', err);
      const errorMsg = err.response?.data?.error || 'Failed to delete source';
      setNotification({
        type: 'error',
        message: errorMsg
      });
      setTimeout(() => setNotification(null), 5000);
    } finally {
      deletingRef.current.delete(sourceId);
    }
  };

  const handleViewChannels = (source) => {
    if (onViewChannelsProp) {
      onViewChannelsProp(source);
    }
  };

  const handleRefreshAccountInfo = async (sourceId) => {
    // Mark this row as loading so the row-level status banner +
    // visible spinner kick in. Previously the per-row Refresh icon
    // started the request but never updated this state, so the only
    // feedback was a tiny rotating SVG inside a button that was
    // hover-hidden — users (rightly) thought it was frozen.
    setSourceRefreshStatus(prev => ({ ...prev, [sourceId]: 'loading' }));

    // Capture the source's pre-refresh state so the poller below
    // can tell when the DB row has actually been updated. We compare
    // against last_refresh_attempt to detect ANY backend write (the
    // backend stamps that field on success, rate_limit, AND error
    // paths — it's only a "the backend tried" marker). The real
    // outcome lives in last_refresh_status, which the poller reads
    // separately.
    const beforeSource = sources.find(s => s.id === sourceId);
    const beforeAttempt = beforeSource?.last_refresh_attempt || null;
    const refreshStartedAt = Date.now();

    // Map backend's last_refresh_status to the UI's row-status dot.
    // 'success' → green, 'rate_limited' → amber/warn, anything else
    // including null/undefined → red error.
    const classifyOutcome = (statusStr) => {
      if (statusStr === 'success') return 'success';
      if (statusStr === 'rate_limited') return 'warn';
      return 'error';
    };

    // Poll the source list in parallel with the POST. The poller
    // returns `{ source, list, outcome }` where `outcome` is the
    // mapped row-status, so the caller can ALWAYS trust this object
    // — no inference required. Previously the poller returned the
    // updated row but the caller assumed "any update == success",
    // which fooled it into reporting 500s as successful refreshes.
    let pollCancelled = false;
    let pollHitTimeout = false;
    const POLL_INTERVAL_MS = 2500;
    const POLL_TIMEOUT_MS = 5 * 60 * 1000; // 5 min ceiling
    const pollCompletion = async () => {
      while (!pollCancelled) {
        await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
        if (pollCancelled) return null;
        if (Date.now() - refreshStartedAt > POLL_TIMEOUT_MS) {
          pollHitTimeout = true;
          return null;
        }
        try {
          const list = await iptvSourcesService.getUserSources();
          const updated = list.find(s => s.id === sourceId);
          if (!updated) return null;
          // Did the backend's stamp move forward?
          const newAttempt = updated.last_refresh_attempt;
          if (newAttempt && newAttempt !== beforeAttempt) {
            return {
              source: updated,
              list,
              outcome: classifyOutcome(updated.last_refresh_status),
              errorMessage: updated.last_refresh_error || null
            };
          }
        } catch (e) {
          // Transient — try again on next tick. Don't kill the loop.
          console.debug('[Refresh poller]', e?.message);
        }
      }
      return null;
    };

    // Race the POST against the poller. Whichever finishes first wins.
    // - POST resolves with success: happy path.
    // - POST rejects (500, network drop, etc.): wait for poller; if
    //   poller returned a stamp update, classify by last_refresh_status
    //   (NOT by "the stamp changed").
    // - Poller resolves first (socket dropped before POST returned):
    //   classify by last_refresh_status.
    const pollPromise = pollCompletion();
    let usedPoller = false;
    let finalStatus = 'error';
    let finalMessage = null;
    let finalType = 'error';

    const applyPollOutcome = (poll) => {
      if (!poll) return false;
      const { source: updated, outcome, errorMessage } = poll;
      setSources(prev => prev.map(s => s.id === sourceId ? updated : s));
      finalStatus = outcome; // 'success' | 'warn' | 'error'
      if (outcome === 'success') {
        finalType = 'success';
        finalMessage = `Refreshed${usedPoller ? ' (recovered via poll)' : ''}: ${(updated.channel_count || 0).toLocaleString()} channels are now in the database.`;
      } else if (outcome === 'warn') {
        finalType = 'warning';
        finalMessage = `Provider rate-limited the refresh. Existing channels were preserved. ${errorMessage ? `(${errorMessage})` : ''}`;
      } else {
        finalType = 'error';
        finalMessage = `Refresh failed: ${errorMessage || 'see backend logs for details'}`;
      }
      return true;
    };

    try {
      const result = await Promise.race([
        iptvSourcesService.refreshAccountInfo(sourceId).then(r => ({ kind: 'post', r })),
        pollPromise.then(r => ({ kind: 'poll', r })),
      ]);

      if (result?.kind === 'poll' && result.r) {
        usedPoller = true;
        pollCancelled = true;
        applyPollOutcome(result.r);
      } else if (result?.kind === 'post' && result.r?.success) {
        pollCancelled = true;
        const post = result.r;
        finalStatus = post.rateLimited ? 'warn' : 'success';
        finalType = post.rateLimited ? 'warning' : 'success';
        finalMessage = post.rateLimited
          ? 'Provider rate-limited the refresh. Existing channels were preserved.'
          : `Successfully refreshed! Loaded ${post.channelCount} channels and ${post.categoryCount} categories.`;
        if (post.source) {
          setSources(prev => prev.map(s => s.id === sourceId ? post.source : s));
        }
      } else if (pollHitTimeout) {
        pollCancelled = true;
        finalStatus = 'error';
        finalType = 'error';
        finalMessage = 'Refresh timed out — check the backend logs and try again.';
      } else {
        pollCancelled = true;
        // POST resolved with success=false. Trust the response body.
        finalStatus = 'error';
        finalType = 'error';
        finalMessage = result?.r?.error || 'Refresh failed.';
      }
    } catch (err) {
      // POST rejected (500, network error, axios timeout, etc.).
      // Give the poller a chance to deliver the backend's stamped
      // outcome — but trust last_refresh_status this time, not the
      // mere fact that the timestamp moved.
      const settled = await pollPromise;
      pollCancelled = true;
      if (settled) {
        usedPoller = true;
        applyPollOutcome(settled);
      } else {
        // No poll signal either — the POST error is all we have to
        // go on. Treat as a hard failure.
        console.error('Error refreshing source:', err);
        finalStatus = 'error';
        finalType = 'error';
        finalMessage = err.response?.data?.error || err.message || 'Failed to refresh source data';
      }
    }

    setSourceRefreshStatus(prev => ({ ...prev, [sourceId]: finalStatus }));
    setNotification({ type: finalType, message: finalMessage });
    setTimeout(() => setNotification(null), finalStatus === 'success' ? 5000 : 8000);

    // Reload everything to pick up any related changes (channel_count,
    // last_successful_refresh, etc.) — same as before. Cheap because
    // it hits the user's row list, not the channel data.
    await loadSources();
    bumpSourceListRevision();
    // Surface in console so we can correlate UI behaviour with logs.
    console.info(
      `[Refresh] Source ${sourceId} finished — status=${finalStatus}${usedPoller ? ' (via poll)' : ''}: ${finalMessage}`
    );
  };

  // Set of source IDs with an in-flight manual stream test. Lets us:
  //   - keep multi-row manual testing genuinely concurrent (no global lock),
  //   - suppress the auto-opened diagnostics modal when more than one
  //     test is running so finishing tests don't fight over the modal,
  //   - prefix toast notifications with the source name so the user knows
  //     which row a status message belongs to even when several finish
  //     near the same time.
  const inflightTestsRef = React.useRef(new Set());

  // ffprobe's stderr often quotes the full stream URL, which for Xtream is
  // http://host/live/<username>/<password>/<id>.ts — so surfacing it verbatim
  // puts credentials on screen (and into any screenshot of this panel). Keep
  // the host, drop the rest.
  const sanitizeStreamError = (msg) => {
    if (!msg) return null;
    return String(msg)
      .replace(/https?:\/\/[^\s"']+/g, (u) => {
        try { return new URL(u).host; } catch (e) { return '[stream url]'; }
      })
      .slice(0, 160);
  };

  const handleTestStreams = async (sourceId, signal) => {
    const source = sources.find(s => s.id === sourceId);
    const sourceName = source?.nickname || source?.name || 'Source';

    // Track this run before it begins so a near-simultaneous second
    // click sees inflightCount > 1 and skips the auto-modal.
    inflightTestsRef.current.add(sourceId);
    const wasSolo = inflightTestsRef.current.size === 1;

    if (!bulkTestingRef.current) setNotification({
      type: 'info',
      message: `Testing streams for ${sourceName}...`
    });

    // Mark the row as "testing" so the STREAMS chip shows a pending
    // state (same persistence the bulk Test-All path uses). Without
    // this the row stayed visually blank during the test AND ended up
    // with no chip even after success — the diagnostics modal was the
    // only feedback.
    setPendingTestResult(sourceId, { status: 'testing' });

    // Same classifier the bulk Test-All path uses so the chip render
    // matches across both flows.
    const classify = (diag) => {
      const passed = diag?.passed ?? 0;
      const tested = diag?.tested ?? 0;
      if (!tested) return 'error';
      if (passed === tested) return 'passed';
      if (passed === 0) return 'failed';
      return 'partial';
    };

    try {
      const result = await iptvSourcesService.testStreams(sourceId, { signal });

      if (result.success && result.diagnostics) {
        const diag = result.diagnostics;
        // Mirror the verdict into the app-wide run store so the drawer can
        // show it from any route.
        recordTestResult(sourceId, {
          status: classify(diag),
          passed: diag?.passed ?? 0,
          tested: diag?.tested ?? 0,
          resolution: (diag?.results || []).find((r) => r.resolution)?.resolution || null,
          error: sanitizeStreamError((diag?.results || []).find((r) => r.error)?.error) || null,
        });
        setTestResult(sourceId, {
          status: classify(diag),
          passed: diag.passed ?? 0,
          tested: diag.tested ?? 0,
          // Sanitised: ffprobe quotes the stream URL, which carries credentials.
          error: sanitizeStreamError((diag?.results || []).find((r) => r.error)?.error) || null,
          diagnostics: diag,
        });

        // Only auto-open the diagnostics modal when this was the sole
        // test in flight at the time we started AND nothing else has
        // queued up while we were waiting. With multiple manual tests
        // running, the modal would otherwise flap to whichever finishes
        // last — the per-row chip is a better persistent indicator the
        // user can click after the fact.
        const stillSolo = wasSolo && inflightTestsRef.current.size === 1;
        const message = `${sourceName}: ${diag.passed}/${diag.tested} streams passed.`;
        if (!bulkTestingRef.current) setNotification({
          type: diag.overallStatus === 'failing' ? 'warning' : diag.overallStatus === 'healthy' ? 'success' : 'info',
          message,
          action: {
            label: 'View Details',
            onClick: () => {
              setDiagnosticsModal({
                isOpen: true,
                diagnostics: diag,
                sourceName
              });
            }
          }
        });
        setTimeout(() => setNotification(null), 8000);

        if (stillSolo) {
          setDiagnosticsModal({
            isOpen: true,
            diagnostics: diag,
            sourceName
          });
        }
      } else {
        // API returned success=false. Persist the failure so the row's
        // chip shows the error state (not an indefinite spinner).
        setTestResult(sourceId, {
          status: 'error',
          error: sanitizeStreamError(result?.error) || 'Test failed',
        });
      }
    } catch (err) {
      // Stop was pressed. Not a failure — leave no verdict behind.
      if (err?.cancelled) {
        removeTestResults([sourceId]);
        clearTestResult(sourceId); // drop the spinner; this one never finished
        return;
      }
      // 503 + toolingUnavailable means OUR prober is broken, not the stream.
      // Recording a failure here would mark healthy sources as dead — and with
      // bucket-wide delete one button away, that is how good accounts get
      // removed over a local Homebrew problem. Clear the pending chip, stop the
      // run (every other source would fail identically) and say it once.
      if (err?.response?.status === 503 && err?.response?.data?.toolingUnavailable) {
        removeTestResults([sourceId]);
        bulkCancelRef.current = true;
        abortTestRun(err.response.data.error);
        if (!toolingWarnedRef.current) {
          toolingWarnedRef.current = true;
          setNotification({
            type: 'error',
            message: `${err.response.data.error} ${err.response.data.hint || ''}`.trim()
          });
        }
        return;
      }
      console.error('Error testing streams:', err);
      const errorMsg = err.response?.data?.error || err?.message || 'Failed to test streams';
      recordTestResult(sourceId, { status: 'failed', passed: 0, tested: 0, error: sanitizeStreamError(errorMsg) });
      setTestResult(sourceId, { status: 'error', error: sanitizeStreamError(errorMsg) });
      if (!bulkTestingRef.current) setNotification({
        type: 'error',
        message: `${sourceName}: ${errorMsg}`
      });
      setTimeout(() => setNotification(null), 5000);
    } finally {
      inflightTestsRef.current.delete(sourceId);
    }
  };

  // Track which scope is currently refreshing so per-card pills can
  // show progress ONLY on the card that fired the refresh (or every
  // card when the user clicked the page-level button). Without this
  // every domain card's "Refresh all" pill spun up the moment any
  // refresh started anywhere — confusing because they weren't actually
  // refreshing.
  const [refreshingScope, setRefreshingScope] = useState(null); // 'all' | domainKey | null

  // AbortController for the in-flight refresh batch. The Cancel button
  // on the Refresh-all pill calls .abort(), which:
  //   - aborts any in-flight axios call immediately (the browser closes
  //     the connection),
  //   - flips refreshCancelledRef so the host-bucket loop stops firing
  //     new requests after the current one returns.
  // The backend route's req 'close' handler picks up the disconnect
  // and exits its own loop, though an in-progress saveChannels() can't
  // be interrupted mid-INSERT — it'll finish that batch then stop.
  const refreshAbortRef = React.useRef(null);
  const refreshCancelledRef = React.useRef(false);

  const cancelRefresh = () => {
    // Diagnostic — if the user reports "I clicked cancel but it kept
    // going", this log proves the handler actually fired vs. the
    // button click never reaching us.
    console.log('[Refresh] Cancel clicked. abortController present:', !!refreshAbortRef.current);
    refreshCancelledRef.current = true;
    if (refreshAbortRef.current) {
      try { refreshAbortRef.current.abort(); } catch (e) {
        console.warn('[Refresh] AbortController.abort() threw', e);
      }
    }
  };

  // Accepts an optional subset of sources to refresh. With no argument
  // (or an empty subset), refreshes every source — the original
  // page-level "Refresh All" behaviour. With a subset (the per-domain
  // "Refresh all" button passes the card's sources), refreshes just
  // those rows but reuses the same host-bucketed concurrency, status
  // tracking, and summary banner so the UX is identical.
  // Refresh-all entry point — accepts an optional `mode` so the four
  // header buttons (ALL / Channels / Movies / Series) all funnel into
  // one host-bucketed concurrency loop and share progress + cancel.
  //   mode='all'      → refreshAccountInfo + VOD ingest        (slowest)
  //   mode='channels' → refreshAccountInfo with skipVod=1      (fastest)
  //   mode='movies'   → refreshVod(kind:'movies')              (VOD only)
  //   mode='series'   → refreshVod(kind:'series')              (VOD only)
  const handleRefreshAll = async (sourcesToRefresh, scopeKey = null, mode = 'all') => {
    const targets = (Array.isArray(sourcesToRefresh) && sourcesToRefresh.length > 0)
      ? sourcesToRefresh
      : sources;
    // A stuck `isRefreshingAll` makes this guard swallow every later click in
    // silence — the button looks alive, nothing reaches the backend, and the
    // only symptom is a failure counter that never moves. The try/finally at
    // the end of this function is what guarantees the flag comes back down.
    if (isRefreshingAll || targets.length === 0) return;

    setIsRefreshingAll(true);
    setRefreshingScope(scopeKey || 'all');
    setRefreshingMode(mode);
    setRefreshProgress({ current: 0, total: targets.length });

    // Fresh AbortController per batch — clearing any leftover from
    // a previous run.
    refreshCancelledRef.current = false;
    refreshAbortRef.current = new AbortController();

    try {

    // Initialize THIS run's sources as loading. Don't wipe sourceRefreshStatus
    // for sources NOT in this run — they may still be showing a
    // success/error badge from a previous refresh.
    const initialStatus = { ...sourceRefreshStatus };
    targets.forEach(source => {
      initialStatus[source.id] = 'loading';
    });
    setSourceRefreshStatus(initialStatus);

    const startTime = Date.now();

    // Helper function to refresh a single source
    const refreshSource = async (source) => {
      try {
        let result;
        if (mode === 'movies' || mode === 'series') {
          // VOD-only path: skips channels entirely (the channel listing
          // hasn't changed). The endpoint stamps just the matching
          // catalog rows. Same cancel semantics as refreshAccountInfo.
          result = await iptvSourcesService.refreshVod(source.id, {
            kind: mode,
            signal: refreshAbortRef.current?.signal,
          });
        } else {
          // 'all' (full pipeline incl. VOD) or 'channels' (skip VOD).
          result = await iptvSourcesService.refreshAccountInfo(source.id, {
            signal: refreshAbortRef.current?.signal,
            skipVod: mode === 'channels',
          });
        }

        // Backend reports rate_limited via HTTP 200 + rateLimited:true.
        // The DB row is now `last_refresh_status='rate_limited'`, which
        // getAccountHealth maps to 'warn' (amber) — not 'error' (red).
        // Show the badge as 'success'-ish ('warn-toned') so the user
        // sees the refresh completed without trying again, but the
        // notification distinguishes it from a clean refresh.
        const isRateLimited = result && result.rateLimited === true;
        setSourceRefreshStatus(prev => ({
          ...prev,
          [source.id]: isRateLimited ? 'warn' : 'success'
        }));
        setRefreshProgress(prev => ({ ...prev, current: prev.current + 1 }));

        if (result.source) {
          setSources(prev => prev.map(s => s.id === source.id ? result.source : s));
        } else if (isRateLimited) {
          // Rate-limit path doesn't include result.source. Re-fetch the
          // row so the table picks up the new last_refresh_status and
          // updated last_refresh_attempt timestamp.
          try {
            const updatedSources = await iptvSourcesService.getUserSources();
            const updatedSource = updatedSources.find(s => s.id === source.id);
            if (updatedSource) {
              setSources(prev => prev.map(s => s.id === source.id ? updatedSource : s));
            }
          } catch (reloadErr) {
            console.warn('Failed to reload source after rate-limit', reloadErr);
          }
        }

        return { sourceId: source.id, status: isRateLimited ? 'rate_limited' : 'success', result };
      } catch (err) {
        // Cancellation isn't a real error — the user hit Cancel. Don't
        // mark the row as errored; just clear the loading badge.
        if (err && err.cancelled) {
          setSourceRefreshStatus(prev => {
            const next = { ...prev };
            delete next[source.id];
            return next;
          });
          setRefreshProgress(prev => ({ ...prev, current: prev.current + 1 }));
          return { sourceId: source.id, status: 'cancelled' };
        }

        console.error(`Error refreshing source ${source.id}:`, err);

        // Update status to error
        setSourceRefreshStatus(prev => ({ ...prev, [source.id]: 'error' }));
        setRefreshProgress(prev => ({ ...prev, current: prev.current + 1 }));

        // Reload sources to get updated failure stats from database
        try {
          const updatedSources = await iptvSourcesService.getUserSources();
          const updatedSource = updatedSources.find(s => s.id === source.id);
          if (updatedSource) {
            setSources(prev => prev.map(s => s.id === source.id ? updatedSource : s));
          }
        } catch (reloadErr) {
          console.error('Failed to reload source after error:', reloadErr);
        }

        return { sourceId: source.id, status: 'error', error: err.message };
      }
    };

    // Smart parallel refresh: group sources by host to avoid rate limiting.
    // Different hosts run in parallel; same host is serialized. Stalker MACs get
    // their own bucket since each MAC is rate-limited separately.
    const sourcesByHost = {};
    targets.forEach(source => {
      const hostKey = getRefreshHostKey(source);
      if (!sourcesByHost[hostKey]) {
        sourcesByHost[hostKey] = [];
      }
      sourcesByHost[hostKey].push(source);
    });

    // Process each host's sources sequentially, but all hosts in parallel.
    // The per-iteration `refreshCancelledRef` check is what lets the
    // Cancel button actually stop the queue — without it, even after
    // an .abort() on the in-flight axios, the loop would keep firing
    // the next source.
    const hostPromises = Object.values(sourcesByHost).map(async (hostSources) => {
      const hostResults = [];
      for (const source of hostSources) {
        if (refreshCancelledRef.current) {
          // Drop the loading badge for any source we never got to so
          // the UI doesn't leave them in a permanent "loading" state.
          setSourceRefreshStatus(prev => {
            const next = { ...prev };
            delete next[source.id];
            return next;
          });
          hostResults.push({ status: 'fulfilled', value: { sourceId: source.id, status: 'cancelled' } });
          continue;
        }
        const result = await refreshSource(source);
        hostResults.push({ status: 'fulfilled', value: result });
      }
      return hostResults;
    });

    // Wait for all hosts to complete and flatten results
    const hostResults = await Promise.all(hostPromises);
    const results = hostResults.flat();
    const wasCancelled = refreshCancelledRef.current;

    const endTime = Date.now();
    const duration = ((endTime - startTime) / 1000).toFixed(1);

    // Count successes / rate-limited / cancelled / failures separately
    // so the summary banner can tell the user something useful instead
    // of just incrementing "failed".
    let successCount = 0;
    let rateLimitedCount = 0;
    let cancelledCount = 0;
    let failCount = 0;

    results.forEach(result => {
      if (result.status !== 'fulfilled') {
        failCount++;
        return;
      }
      const v = result.value || {};
      if (v.status === 'success') successCount++;
      else if (v.status === 'rate_limited') rateLimitedCount++;
      else if (v.status === 'cancelled') cancelledCount++;
      else failCount++;
    });

    // No final `loadSources()` here — per-source rows were already
    // updated incrementally inside `refreshSource()` via
    // `setSources(prev => prev.map(...))`, so our local state is
    // current. The previous explicit reload (combined with
    // `bumpSourceListRevision()` which fires *another* reload via
    // the useEffect on sourceListRevision) caused two consecutive
    // `loading=true` flashes — the list collapsed to a spinner
    // twice, hiding the per-row health badges and the success/
    // failure summary banner that this function sets next. Refresh-
    // all doesn't add or remove sources, so the AppContext's
    // userSources doesn't need a bump either.

    setRefreshProgress({ current: 0, total: 0 });
    refreshAbortRef.current = null;
    refreshCancelledRef.current = false;

    // Set persistent summary (user must dismiss it).
    setRefreshSummary({ successCount, failCount, rateLimitedCount, cancelledCount, wasCancelled, duration });

    // Clear success badges after 8 seconds, keep error badges
    setTimeout(() => {
      setSourceRefreshStatus(prev => {
        const newStatus = {};
        Object.keys(prev).forEach(key => {
          if (prev[key] === 'error') {
            newStatus[key] = prev[key]; // Keep error status
          }
        });
        return newStatus;
      });
    }, 8000);
    } finally {
      // Unconditionally, and last: an exception anywhere above must not leave
      // isRefreshingAll stuck true, which silently blocks every later refresh.
      setIsRefreshingAll(false);
      setRefreshingScope(null);
      setRefreshingMode(null);
    }
  };

  const handleEditCredentials = async (sourceId, credentials) => {
    try {
      // Update credentials
      await iptvSourcesService.updateSourceCredentials(sourceId, credentials);

      // Show success notification
      setNotification({
        type: 'success',
        message: 'Credentials updated successfully! Refreshing channels...'
      });
      setTimeout(() => setNotification(null), 5000);

      // Refresh account info to fetch new channels with updated credentials
      await handleRefreshAccountInfo(sourceId);
    } catch (err) {
      console.error('Error updating credentials:', err);
      const errorMsg = err.response?.data?.error || 'Failed to update credentials';
      setNotification({
        type: 'error',
        message: errorMsg
      });
      setTimeout(() => setNotification(null), 5000);
      throw err; // Re-throw so the row's local state can settle
    }
  };

  return (
    <div className="space-y-6">
      {/* Notification routed through the global ToastContainer for a
          single source of truth. Renders nothing locally — the
          observer in ToastContainer listens to the global 'showToast'
          event and the broadcast-monitor chyron styling lives there.
          This effect fires when setNotification(...) is called from
          any of the handlers and forwards to the container. */}
      <NotificationBridge notification={notification} onConsumed={() => setNotification(null)} />


      {/* Refresh Summary Banner — three states:
            all-good (green), some rate-limited (amber, transient),
            some failed (still amber/red). Rate-limited is amber not
            red because the data is intact and the failure is upstream
            throttling, not an account problem. */}
      {refreshSummary && (
        <div className={`rounded-xl border px-4 py-3 mb-4 ${
          refreshSummary.failCount === 0 && (refreshSummary.rateLimitedCount || 0) === 0
            ? 'bg-emerald-900/50 border-emerald-500/40 text-emerald-100'
            : 'bg-amber-900/50 border-amber-500/40 text-amber-100'
        }`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {refreshSummary.failCount === 0 && (refreshSummary.rateLimitedCount || 0) === 0 ? (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              ) : (
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              )}
              <span className="font-medium">
                {refreshSummary.wasCancelled ? 'Refresh cancelled' : 'Refresh complete'} in {refreshSummary.duration}s:
                {' '}{refreshSummary.successCount} succeeded
                {refreshSummary.rateLimitedCount > 0 && (
                  <span className="text-amber-300">, {refreshSummary.rateLimitedCount} rate-limited (provider throttling — try again in a few minutes)</span>
                )}
                {refreshSummary.cancelledCount > 0 && (
                  <span className="text-slate-300">, {refreshSummary.cancelledCount} skipped</span>
                )}
                {refreshSummary.failCount > 0 && <span className="text-red-300">, {refreshSummary.failCount} failed</span>}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {/* The summary used to state a failure count and stop, leaving the
                  user to hunt for red rows across every domain card. These hand
                  the run's outcome straight to the bucket that holds it. */}
              {tabCounts.failing > 0 && (
                <button
                  type="button"
                  onClick={() => { setActiveTab('failing'); setRefreshSummary(null); }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-2.5 py-1.5 text-xs font-medium text-red-100 transition-colors duration-150 hover:bg-red-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/70"
                >
                  Review failing
                  <span className="font-mono tabular-nums">{tabCounts.failing}</span>
                </button>
              )}
              {tabCounts.throttled > 0 && (
                <button
                  type="button"
                  onClick={() => { setActiveTab('throttled'); setRefreshSummary(null); }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-100 transition-colors duration-150 hover:bg-amber-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
                >
                  View throttled
                  <span className="font-mono tabular-nums">{tabCounts.throttled}</span>
                </button>
              )}
            <button
              onClick={() => setRefreshSummary(null)}
              className="text-current opacity-70 hover:opacity-100 transition-opacity p-1"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-3xl font-semibold text-slate-100 mb-2">My IPTV Sources</h2>
          <p className="text-sm text-slate-400">
            Manage your IPTV sources and click on one to view its channels
          </p>
        </div>
        {/* Wraps rather than overflowing: the refresh bank grew a scope label,
            and this cluster (sort + refresh + add) is ~970px on its own. Without
            wrapping it pushes the whole page sideways on a narrow window. */}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <SortMenu
            label="Sort all"
            value={globalSortKey}
            onChange={(k) => setGlobalSortKey(k)}
            onResetOverrides={
              Object.keys(domainSortKeys).length > 0 ? resetAllDomainSortOverrides : null
            }
          />
          {/* ── Refresh control bank ────────────────────────────────
              Four scopes stitched into one emerald shell — ALL is the
              primary action (heavier weight + slightly brighter fill),
              the three sub-scopes (Channels / Movies / Series) sit
              shoulder-to-shoulder so the user reads what each one
              actually does without opening a menu. The active cell
              swaps its label for the live "32/75" progress count;
              the other three lock to communicate "only one scope at
              a time." Cancel appears as a sibling chip so the bank's
              internal structure stays consistent in both states.

              No layout shift on activation — each cell carries a
              min-width sized for its longest legible state. */}
          {(() => {
            // The bank refreshes whatever the active tab is showing, so the
            // tab doubles as the refresh scope. On Throttled it is held shut
            // while the cooldown runs: firing again there is the one action
            // that makes the user's problem worse.
            const allDisabled = visibleSources.length === 0 || throttleHeld;
            const REFRESH_MODES = [
              {
                key: 'all',
                // "Everything" not "ALL": the bucket tabs directly below have
                // their own "All", and the two meant different nouns — all
                // DATA TYPES here vs all SOURCES there — while sitting 40px
                // apart. Same word, different scope, is the whole reason this
                // control read as a second row of tabs.
                label: 'Refresh everything',
                title: 'Channels + Movies + TV Series. Slowest (~5 min/source).',
                primary: true,
                minW: 'min-w-[72px]',
                renderIcon: (cls) => (
                  <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                )
              },
              {
                key: 'channels',
                label: 'Channels',
                title: 'Live channel listings only. Fast (~20s/source).',
                minW: 'min-w-[112px]',
                renderIcon: (cls) => (
                  <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.55a11 11 0 0 1 14.08 0" />
                    <path d="M1.42 9a16 16 0 0 1 21.16 0" />
                    <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                    <circle cx="12" cy="20" r="1" fill="currentColor" stroke="none" />
                  </svg>
                )
              },
              {
                key: 'movies',
                label: 'Movies',
                title: 'VOD movies catalog only. ~2 min/source.',
                minW: 'min-w-[98px]',
                renderIcon: (cls) => (
                  <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <path d="M10 9.5l5 2.5-5 2.5z" fill="currentColor" stroke="none" />
                  </svg>
                )
              },
              {
                key: 'series',
                label: 'TV Series',
                title: 'VOD series catalog only. ~2 min/source.',
                minW: 'min-w-[102px]',
                renderIcon: (cls) => (
                  <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="8" width="13" height="11" rx="1.5" />
                    <path d="M7 8V5h14v11h-3" />
                  </svg>
                )
              }
            ];

            return (
              <>
                <div
                  role="group"
                  aria-label="Refresh"
                  className={[
                    'inline-flex items-stretch rounded-xl overflow-hidden',
                    'border border-emerald-500/40 bg-slate-950/30',
                    'shadow-lg shadow-emerald-900/20',
                    allDisabled ? 'opacity-40 pointer-events-none' : ''
                  ].filter(Boolean).join(' ')}
                >
                  {REFRESH_MODES.map((mode, idx) => {
                    const isActive = refreshingMode === mode.key;
                    const isLocked = isRefreshingAll && !isActive;
                    return (
                      <button
                        key={mode.key}
                        type="button"
                        onClick={() =>
                          handleRefreshAll(visibleSources, null, mode.key)
                        }
                        disabled={isLocked}
                        onMouseEnter={() => setHoveredMode(mode.key)}
                        onMouseLeave={() => setHoveredMode(null)}
                        onFocus={() => setHoveredMode(mode.key)}
                        onBlur={() => setHoveredMode(null)}
                        title={isActive
                          ? `Refreshing ${refreshProgress.current}/${refreshProgress.total} sources — ${mode.label}…`
                          : mode.title}
                        aria-label={mode.title}
                        aria-pressed={isActive}
                        className={[
                          'group/cell relative inline-flex items-center gap-1.5 px-3 py-2.5',
                          'transition-[background-color,color,opacity] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
                          idx > 0 ? 'border-l border-emerald-500/25' : '',
                          mode.minW,
                          // STATE PRIORITY: active > locked > primary > default
                          isActive
                            ? 'bg-emerald-500/25 text-emerald-50'
                            : isLocked
                            ? 'bg-transparent text-emerald-200/25 cursor-not-allowed'
                            : mode.primary
                            ? 'bg-emerald-500/[0.14] text-emerald-50 hover:bg-emerald-500/[0.22]'
                            : 'bg-transparent text-emerald-200/85 hover:bg-emerald-500/[0.10] hover:text-emerald-50'
                        ].filter(Boolean).join(' ')}
                      >
                        {mode.renderIcon(`w-4 h-4 flex-shrink-0 ${isActive ? 'animate-spin' : ''}`)}
                        {isActive ? (
                          <span className="inline-flex items-baseline gap-1.5 leading-none">
                            <span
                              className="font-mono tabular-nums text-[11px] font-semibold text-emerald-100"
                              aria-live="polite"
                            >
                              {refreshProgress.current}/{refreshProgress.total}
                            </span>
                            <span
                              className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.16em] text-emerald-200/85"
                            >
                              {mode.label}
                            </span>
                          </span>
                        ) : (
                          <span
                            className={[
                              'font-mono font-semibold uppercase leading-none',
                              mode.primary
                                ? 'text-[10.5px] tracking-[0.22em]'
                                : 'text-[10px] tracking-[0.16em]'
                            ].join(' ')}
                          >
                            {mode.label}
                          </span>
                        )}
                        {/* Hairline underline on hover for non-primary,
                            non-active cells — gives a "selected/about-to-fire"
                            tell without changing layout. */}
                        {!isActive && !isLocked && !mode.primary && (
                          <span
                            aria-hidden
                            className="pointer-events-none absolute inset-x-2 bottom-[3px] h-px bg-emerald-300/0 group-hover/cell:bg-emerald-300/50 transition-colors duration-150"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Cancel — sibling chip in rose. Only renders mid-flight.
                    Slim gap (gap-1.5 in the parent flex) sets it apart
                    from the emerald bank without orphaning it. */}
                {isRefreshingAll && (
                  <button
                    onClick={cancelRefresh}
                    title="Stop the in-flight refresh"
                    aria-label="Cancel refresh"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-500/15 hover:bg-rose-500/25 hover:border-rose-500/65 text-rose-100 px-3 py-2.5 transition-colors duration-150 shadow-lg shadow-rose-900/20"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M6 18L18 6M6 6l12 12" />
                    </svg>
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em]">Cancel</span>
                  </button>
                )}
              </>
            );
          })()}
          <button
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-blue-500/40 bg-blue-500/20 px-4 py-2.5 text-sm font-semibold text-blue-100 hover:bg-blue-500/30 hover:border-blue-500/60 transition-all shadow-lg shadow-blue-900/20"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
            </svg>
            Add IPTV Source
          </button>
        </div>
      </header>

      {/* Status filter — sits under the header because it scopes everything
          below it, including the emerald refresh bank above: selecting a tab
          narrows what ALL / CHANNELS / MOVIES / SERIES will refresh. That is
          the whole point of the control. Rechecking only the failed sources is
          "pick Failing, press ALL" rather than a second row of buttons. */}
      {!loading && !error && sources.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          {/* Five tabs measure 427px against ~358px of phone width, so the strip
              scrolls below sm and the selected tab is pulled into view. The edge
              fade is what tells the user there is more to the right; above sm the
              strip fits (574px in >=608px) and the mask is removed so the last
              tab is not dimmed for no reason. */}
          <div className="max-w-full overflow-x-auto [mask-image:linear-gradient(to_right,black_88%,transparent)] sm:[mask-image:none]">
          <SourceFilterTabs
            value={activeTab}
            onChange={setActiveTab}
            counts={tabCounts}
            disabled={isRefreshingAll}
          />
          </div>

          {/* Scope + cost live on this line, not hanging off the toolbar. It is
              already the page's slot for contextual text, it is left-aligned
              against the tabs that set the scope, and it leaves the header a
              single row of controls that share one vertical centre. Throttle
              and expiry guidance outrank the estimate on those two tabs. */}
          {!(activeTab === 'throttled' || activeTab === 'expired') && visibleSources.length > 0 && (
            <p className="text-xs text-slate-500">
              Refreshing{' '}
              <span className="font-mono tabular-nums text-slate-300">{visibleSources.length}</span>
              {activeTab !== 'all' ? ` ${activeTab}` : ''}
              {' '}{visibleSources.length === 1 ? 'source' : 'sources'}
              {' · '}
              <span className="text-slate-300">
                {(() => {
                  const m = hoveredMode || 'all';
                  return m === 'all' ? 'Everything' : m === 'series' ? 'TV Series' : m.charAt(0).toUpperCase() + m.slice(1);
                })()}
              </span>
              {' '}
              <span className="font-mono tabular-nums text-slate-300">
                {formatDuration(estimateSeconds(hoveredMode || 'all'))}
              </span>
            </p>
          )}

          {(activeTab === 'throttled' || activeTab === 'expired') && (
            <p className="text-xs text-slate-400">
              {activeTab === 'throttled' && throttleReadyInMs > 0 ? (
                <>
                  Providers throttle by host and clear on their own. Retrying now extends the block
                  {' — '}
                  <span className="font-mono tabular-nums text-amber-300">
                    ready in {formatWait(throttleReadyInMs)}
                  </span>.
                </>
              ) : activeTab === 'expired' ? (
                <>
                  Subscription end date has passed. Refresh to pick up a renewal
                  {expiringSoonCount > 0 && (
                    <>
                      {' — '}
                      <span className="font-mono tabular-nums text-violet-300">{expiringSoonCount}</span>
                      {' '}more {expiringSoonCount === 1 ? 'expires' : 'expire'} within 14 days
                    </>
                  )}.
                </>
              ) : null}
            </p>
          )}

          {/* Bucket-wide actions. Test is an emerald outline like the per-host
              Test all; Remove stays quiet and only tints red on hover, the same
              way the per-host delete does — destructive controls here are
              reachable, never eye-catching. */}
          {activeTab !== 'all' && visibleSources.length > 0 && (
            <div className="flex items-center gap-2 sm:ml-auto">
              <button
                type="button"
                onClick={handleTestVisible}
                disabled={bulkTesting || isRefreshingAll}
                className={[
                  'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold',
                  'transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70',
                  bulkTesting
                    ? 'border-blue-500/40 bg-blue-500/10 text-blue-200'
                    : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300 hover:border-emerald-500/50 hover:bg-emerald-500/15',
                  isRefreshingAll && !bulkTesting ? 'opacity-40 cursor-not-allowed' : '',
                ].filter(Boolean).join(' ')}
              >
                {bulkTesting ? (
                  <>
                    <svg className="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    <span className="font-mono tabular-nums">Testing</span>
                  </>
                ) : (
                  <>
                    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Test all <span className="font-mono tabular-nums">{visibleSources.length}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setBulkDelete({ sources: visibleSources, groups: domainGroups })}
                disabled={bulkTesting || isRefreshingAll}
                className={[
                  'inline-flex items-center gap-1.5 rounded-lg border border-slate-700/70 bg-slate-900/40 px-3 py-1.5 text-xs font-semibold text-slate-400',
                  'transition-colors duration-150 hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-200',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/70',
                  bulkTesting || isRefreshingAll ? 'opacity-40 cursor-not-allowed' : '',
                ].filter(Boolean).join(' ')}
              >
                <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
                Remove all <span className="font-mono tabular-nums">{visibleSources.length}</span>
              </button>
            </div>
          )}
        </div>
      )}

      <BulkDeleteModal
        open={!!bulkDelete}
        tabLabel={activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}
        sources={bulkDelete?.sources || []}
        groups={bulkDelete?.groups || []}
        deleting={bulkDeleting}
        progress={bulkDeleteProgress}
        elapsedMs={bulkDeleteElapsedMs}
        onCancel={() => { if (!bulkDeleting) setBulkDelete(null); }}
        onConfirm={handleBulkDeleteConfirmed}
      />

      {/* Loading state */}
      {loading && (
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <div className="inline-block w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mb-3"></div>
            <p className="text-sm text-slate-400">Loading sources...</p>
          </div>
        </div>
      )}

      {/* Error state */}
      {error && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4">
          <div className="flex items-start gap-3">
            <svg className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <h3 className="text-sm font-semibold text-red-200 mb-1">Error</h3>
              <p className="text-sm text-red-100/80">{error}</p>
            </div>
            <button
              onClick={loadSources}
              className="text-sm text-red-300 hover:text-red-200 underline"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Empty state */}
      {!loading && !error && sources.length === 0 && (
        <div className="rounded-xl border-2 border-dashed border-slate-700 bg-slate-900/30 p-12 text-center">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-slate-800 text-slate-500 mb-4">
            <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
            </svg>
          </div>
          <h3 className="text-lg font-semibold text-slate-200 mb-2">No IPTV sources yet</h3>
          <p className="text-sm text-slate-400 mb-4">Add an IPTV source to get started</p>
          <button
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-blue-500/40 bg-blue-500/20 px-4 py-2.5 text-sm font-medium text-blue-100 hover:bg-blue-500/30 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
            </svg>
            Add IPTV Source
          </button>
        </div>
      )}

      {/* Bucket is empty — a distinct state from "no sources at all". Reaching
          zero Failing is the outcome the user is working toward, so it reads as
          a result rather than a blank panel. */}
      {!loading && !error && sources.length > 0 && visibleSources.length === 0 && (
        <div className="mt-4 rounded-xl border border-slate-700/70 bg-slate-900/30 px-6 py-10 text-center">
          {activeTab === 'failing' ? (
            <>
              <h3 className="text-base font-semibold text-emerald-100">Nothing is failing</h3>
              <p className="mt-1.5 text-sm text-slate-400">
                All <span className="font-mono tabular-nums text-slate-200">{sources.length}</span> sources
                last refreshed without an error.
              </p>
            </>
          ) : activeTab === 'expired' ? (
            <>
              <h3 className="text-base font-semibold text-slate-100">Nothing has expired</h3>
              <p className="mt-1.5 text-sm text-slate-400">
                {expiringSoonCount > 0 ? (
                  <>
                    <span className="font-mono tabular-nums text-slate-200">{expiringSoonCount}</span>
                    {' '}{expiringSoonCount === 1 ? 'subscription expires' : 'subscriptions expire'} within 14 days.
                  </>
                ) : (
                  <>Every subscription with an end date is still in date.</>
                )}
              </p>
            </>
          ) : activeTab === 'throttled' ? (
            <>
              <h3 className="text-base font-semibold text-slate-100">No providers are throttling you</h3>
              <p className="mt-1.5 text-sm text-slate-400">
                Hosts land here when they answer a refresh with a rate limit. They clear on their own.
              </p>
            </>
          ) : (
            <>
              <h3 className="text-base font-semibold text-slate-100">No working sources</h3>
              <p className="mt-1.5 text-sm text-slate-400">
                Every source last refreshed with an error or a throttle. Check Failing to see what happened.
              </p>
            </>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className="mt-4 inline-flex items-center rounded-lg border border-slate-600/70 bg-slate-800/50 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors duration-150 hover:bg-slate-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/70"
          >
            Show all sources
          </button>
        </div>
      )}

      {/* Sources list — one section per domain, single column for easy scanning */}
      {!loading && !error && visibleSources.length > 0 && (
        <div className="space-y-3">
          {domainGroups.map((group) => (
            <DomainSection
              key={group.key}
              group={group}
              sortKey={sortKeyForDomain(group.key)}
              sortInheritsGlobal={!domainSortKeys[group.key]}
              globalSortKey={globalSortKey}
              onChangeSort={(k) => setSortForDomain(group.key, k)}
              sourceRefreshStatus={sourceRefreshStatus}
              testResults={testResults}
              onSetTestResult={setTestResult}
              onSetPendingTestResult={setPendingTestResult}
              onRemoveTestResults={removeTestResults}
              onEdit={handleEditNickname}
              onDelete={handleDelete}
              onViewChannels={handleViewChannels}
              onRefreshAccountInfo={handleRefreshAccountInfo}
              onRefreshAllInGroup={() => handleRefreshAll(group.sources, group.key)}
              onCancelRefresh={cancelRefresh}
              // Only the card whose refresh is in flight shows the
              // progress pill. Other cards see `isRefreshingAll`
              // (which globally serializes refresh calls) reflected
              // as `disabled` so they can't fire a parallel refresh,
              // but they keep their "Refresh all" label intact.
              isRefreshingThisGroup={refreshingScope === group.key || refreshingScope === 'all'}
              isRefreshingAny={isRefreshingAll || throttleHeld}
              refreshProgress={refreshProgress}
              onEditCredentials={handleEditCredentials}
              onTestStreams={handleTestStreams}
              onShowDiagnostics={(source, diagnostics) => {
                setDiagnosticsModal({
                  isOpen: true,
                  diagnostics,
                  sourceName: source.nickname || source.name || 'Source',
                });
              }}
            />
          ))}
        </div>
      )}

      {/* Stream Diagnostics Modal */}
      <StreamDiagnosticsModal
        isOpen={diagnosticsModal.isOpen}
        onClose={() => setDiagnosticsModal({ isOpen: false, diagnostics: null, sourceName: '' })}
        diagnostics={diagnosticsModal.diagnostics}
        sourceName={diagnosticsModal.sourceName}
      />
    </div>
  );
};

export default MyIPTVs;
