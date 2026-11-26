import React, { useEffect, useState } from 'react';
import iptvSourcesService from '../../../services/iptvSourcesService';
import { stampRun } from '../../../components/refreshRunFormat';
import { showToast } from '../../../components/Toast';

const RESULT_BADGE = { ok: 'success', rate_limited: 'warn', failed: 'error', skipped: 'error' };

// Server-side refresh runs: start one, follow it, cancel it, and the per-row
// status badges and summary the run produces.
export function useRefreshRun({ sources, setSources }) {
  const [isRefreshingAll, setIsRefreshingAll] = useState(false);
  const [refreshProgress, setRefreshProgress] = useState({ current: 0, total: 0 });
  const [sourceRefreshStatus, setSourceRefreshStatus] = useState({}); // Track status per source: { sourceId: 'loading' | 'success' | 'error' }
  // Which scope is being refreshed right now — null when idle, otherwise
  // one of 'all' | 'channels' | 'movies' | 'series'. Drives the active
  // cell's visual state in the segmented refresh group.
  const [refreshingMode, setRefreshingMode] = useState(null);
  const [refreshSummary, setRefreshSummary] = useState(null); // { successCount, failCount, duration }

  // Track which scope is currently refreshing so per-card pills can
  // show progress ONLY on the card that fired the refresh (or every
  // card when the user clicked the page-level button). Without this
  // every domain card's "Refresh all" pill spun up the moment any
  // refresh started anywhere — confusing because they weren't actually
  // refreshing.
  const [refreshingScope, setRefreshingScope] = useState(null); // 'all' | domainKey | null

  // Refreshes run on the server as a job (backend/services/sourceRefreshJobs.js).
  // This page starts a run and follows it: leaving the page or closing the tab
  // no longer stops it (it used to be a loop in this page, and a TV Series
  // refresh died at 24 of 196 accounts when its tab closed), and coming back
  // picks the running one up again. The sidebar shows it from every page.
  const followRef = React.useRef(null); // { runId, timer, lastDone }
  const [activeRun, setActiveRun] = useState(null); // the followed run's latest status

  const followRun = React.useCallback((run, scopeKey = 'all') => {
    if (followRef.current?.runId === run.id) return;
    if (followRef.current) clearTimeout(followRef.current.timer);
    const state = { runId: run.id, timer: null, lastDone: -1, rowsAt: 0, inFlightKey: '' };
    followRef.current = state;
    setIsRefreshingAll(true);
    setRefreshingScope(scopeKey || 'all');
    setRefreshingMode(run.mode);
    setRefreshProgress({ current: run.done || 0, total: run.total || 0 });

    const tick = async () => {
      if (followRef.current !== state) return;
      let r = null;
      try {
        const { running, runs } = await iptvSourcesService.getRefreshJobStatus();
        r = (running && running.id === state.runId ? running : runs.find(x => x.id === state.runId)) || null;
      } catch (err) {
        console.warn('[Refresh] status poll failed', err);
      }
      if (followRef.current !== state) return;
      if (r) {
        setActiveRun(r.status === 'running' ? stampRun(r) : null);
        setRefreshProgress({ current: r.done, total: r.total });
        const finished = r.status !== 'running';
        // The accounts in flight get their spinner badge on every poll; a run's
        // first account is in progress before anything is "done".
        const inFlight = finished ? [] : (r.current || []).map(c => String(c.id));
        const inFlightKey = inFlight.join(',');
        if (inFlightKey !== state.inFlightKey) {
          const was = state.inFlightKey ? state.inFlightKey.split(',') : [];
          state.inFlightKey = inFlightKey;
          setSourceRefreshStatus(prev => {
            const next = { ...prev };
            was.forEach(id => { if (next[id] === 'loading' && !inFlight.includes(id)) delete next[id]; });
            inFlight.forEach(id => { next[id] = 'loading'; });
            return next;
          });
        }
        if (r.done !== state.lastDone || finished) {
          state.lastDone = r.done;
          try {
            const results = await iptvSourcesService.getRefreshJobResults(r.id);
            setSourceRefreshStatus(prev => {
              const next = { ...prev };
              for (const [id, o] of Object.entries(results)) {
                if (o.status === 'cancelled') delete next[id];
                else next[id] = RESULT_BADGE[o.status] || 'error';
              }
              inFlight.forEach(id => { next[id] = 'loading'; });
              return next;
            });
          } catch (_) { /* next tick */ }
          // Row details (channel counts, health) from the server, at most every 15 s.
          if (finished || Date.now() - state.rowsAt > 15000) {
            state.rowsAt = Date.now();
            iptvSourcesService.getUserSources().then(setSources).catch(() => {});
          }
        }
        if (finished) {
          followRef.current = null;
          setActiveRun(null);
          const secs = r.finished_at && r.started_at
            ? ((new Date(r.finished_at) - new Date(r.started_at)) / 1000).toFixed(1) : '—';
          setRefreshSummary({
            successCount: r.ok, failCount: r.failed, rateLimitedCount: r.rate_limited,
            cancelledCount: Math.max(0, r.total - r.done), skippedCount: r.skipped,
            wasCancelled: r.status === 'cancelled', interrupted: r.status === 'interrupted', duration: secs
          });
          setRefreshProgress({ current: 0, total: 0 });
          setIsRefreshingAll(false);
          setRefreshingScope(null);
          setRefreshingMode(null);
          // Clear success badges after 8 seconds, keep error badges
          setTimeout(() => {
            setSourceRefreshStatus(prev => {
              const kept = {};
              Object.keys(prev).forEach(k => { if (prev[k] === 'error') kept[k] = prev[k]; });
              return kept;
            });
          }, 8000);
          return;
        }
      }
      state.timer = setTimeout(tick, 2000);
    };
    tick();
  }, [setSources]);

  // A run started earlier or elsewhere (another tab, a resume after a server
  // restart) is going: follow it. Checked on arrival and every 20 s while idle.
  useEffect(() => {
    let alive = true;
    const check = () => {
      if (followRef.current || document.hidden) return;
      iptvSourcesService.getRefreshJobStatus()
        .then(({ running }) => { if (alive && running && !followRef.current) followRun(running, 'all'); })
        .catch(() => {});
    };
    check();
    const idle = setInterval(check, 20000);
    return () => {
      alive = false;
      clearInterval(idle);
      if (followRef.current) clearTimeout(followRef.current.timer);
      followRef.current = null;
    };
  }, [followRun]);

  const cancelRefresh = async () => {
    const runId = followRef.current?.runId;
    if (!runId) return;
    try {
      await iptvSourcesService.cancelRefreshJob(runId);
      showToast('Stopping the refresh after the accounts in progress', 'info');
    } catch (err) {
      showToast(`Couldn't cancel: ${err.message}`, 'error');
    }
  };

  // Start a refresh run on the server. With a subset (a domain card's
  // "Refresh all"), only those accounts; otherwise every account shown.
  //   mode='all'      → channels, then movies + series        (slowest)
  //   mode='channels' → channels and account info only        (fastest)
  //   mode='movies'   → movies only
  //   mode='series'   → TV series only
  const handleRefreshAll = async (sourcesToRefresh, scopeKey = null, mode = 'all', scopeLabel = null) => {
    const targets = (Array.isArray(sourcesToRefresh) && sourcesToRefresh.length > 0)
      ? sourcesToRefresh
      : sources;
    if (targets.length === 0) return;
    if (isRefreshingAll) {
      // One run at a time: say so instead of ignoring the click.
      showToast('A refresh is already running — wait for it or cancel it first', 'info');
      return;
    }
    const everyAccount = targets.length === sources.length;
    try {
      setRefreshSummary(null);
      setSourceRefreshStatus(prev => {
        const next = { ...prev };
        targets.forEach(s => { delete next[s.id]; });
        return next;
      });
      const { run, alreadyRunning } = await iptvSourcesService.startRefreshJob({
        mode,
        sourceIds: everyAccount ? undefined : targets.map(s => s.id),
        scope: scopeLabel || scopeKey || undefined,
      });
      if (alreadyRunning) showToast('A refresh is already running — showing it', 'info');
      window.dispatchEvent(new Event('source-refresh-started'));
      followRun(run, alreadyRunning ? 'all' : (scopeKey || 'all'));
    } catch (err) {
      const msg = err?.response?.data?.error || err.message;
      showToast(`Couldn't start the refresh: ${msg}`, 'error');
    }
  };

  return {
    isRefreshingAll,
    refreshProgress,
    sourceRefreshStatus,
    setSourceRefreshStatus,
    refreshingMode,
    refreshSummary,
    setRefreshSummary,
    refreshingScope,
    activeRun,
    cancelRefresh,
    handleRefreshAll,
  };
}

export default useRefreshRun;
