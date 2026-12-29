import { useCallback, useEffect, useRef, useState } from 'react';
import SessionManager from '../../utils/sessionManager';
import { getToken } from '../../utils/authToken';
import { syncProgress } from './syncProgress';

const POLL_MS = 2000;
// The worker re-launches itself at low priority before it records its run.
const START_LIMIT_MS = 60000;
// A run that is neither running nor finished, or a server that does not answer, this many polls in a row.
const LOST_POLLS = 15;

const CLOSED = { status: 'starting', sources: [], currentSource: 0, totalSources: 0, error: null };
const auth = () => ({ Authorization: `Bearer ${getToken()}` });

async function syncStatus() {
  const response = await fetch('/api/epg-sync/status', { headers: auth() });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * Refreshing every EPG source: starts the background sync, follows its run until it ends, and
 * joins one the user already started. The sidebar shows the scheduled ones.
 */
export default function useEpgRefresh({ sources, onSourcesUpdated }) {
  const [refreshing, setRefreshing] = useState(false);
  const [showRefreshModal, setShowRefreshModal] = useState(false);
  const [refreshProgress, setRefreshProgress] = useState(CLOSED);

  const latest = useRef({});
  latest.current = { sources, onSourcesUpdated };
  const timer = useRef(null);
  const mounted = useRef(true);
  // Counts the refreshes asked for: an older one still waiting for an answer gives way.
  const turn = useRef(0);

  const finish = useCallback(async (progress) => {
    clearTimeout(timer.current);
    setRefreshProgress(progress);
    setRefreshing(false);
    try {
      const response = await fetch(`/api/epg/${SessionManager.getSessionId()}/sources?_t=${Date.now()}`);
      const data = response.ok ? await response.json() : null;
      if (mounted.current && data?.sources) latest.current.onSourcesUpdated?.(data.sources);
    } catch (error) {
      console.error('[EPG REFRESH] Could not reload the sources:', error);
    }
  }, []);

  /** Follow run `runId`, or the first run newer than `afterId`, until it ends; then `next`, if given. */
  const follow = useCallback(({ runId = null, afterId = 0, note = null, next = null }) => {
    const mine = ++turn.current;
    const startedAt = Date.now();
    let id = runId;
    let lastRun = null;
    let lost = 0;

    const end = (run) => (next ? next() : finish(syncProgress(run, latest.current.sources, { finished: true })));
    const stop = (error) => finish({ ...syncProgress(lastRun, latest.current.sources, { finished: true }), error });
    const poll = async () => {
      let status = null;
      try { status = await syncStatus(); } catch (error) { console.error('[EPG REFRESH] Status:', error); }
      if (!mounted.current || turn.current !== mine) return undefined;

      if (status) {
        const { running, stalled, runs = [] } = status;
        // A sync that was already going when this one was asked for is the one to follow.
        if (!id) id = running?.id ?? runs.find((r) => r.id > afterId)?.id ?? null;
        if (running && running.id === id) {
          lastRun = running;
          lost = 0;
          const progress = syncProgress(running, latest.current.sources);
          setRefreshProgress(note ? { ...progress, currentMessage: note } : progress);
        } else {
          const ended = id && runs.find((r) => r.id === id);
          if (ended) return end(ended);
          // A scheduled run that found nothing new leaves no row behind; one that is only quiet is `stalled`.
          if (id && lastRun?.trigger === 'schedule' && stalled?.id !== id) return end(lastRun);
          if (!id && Date.now() - startedAt > START_LIMIT_MS) return stop('The guide update did not start. Please try again.');
          if (id) lost += 1;
        }
      } else lost += 1;

      if (lost >= LOST_POLLS) return stop(status ? 'The guide update stopped before it finished.' : 'Lost contact with the server. The update may still be running.');
      timer.current = setTimeout(poll, POLL_MS);
      return undefined;
    };
    clearTimeout(timer.current);
    return poll();
  }, [finish]);

  // Join a refresh that is already running, once the parent has the sources.
  const hasSources = sources.length > 0;
  useEffect(() => {
    if (!hasSources) return undefined;
    const seen = turn.current;
    let current = true;
    syncStatus().then(({ running }) => {
      if (!current || turn.current !== seen || running?.trigger !== 'manual') return;
      setRefreshing(true);
      setShowRefreshModal(true);
      follow({ runId: running.id });
    }).catch((error) => console.error('[EPG REFRESH] Error checking refresh status:', error));
    return () => { current = false; };
  }, [hasSources, follow]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(timer.current); };
  }, []);

  const refreshEpgData = async () => {
    turn.current += 1;
    setRefreshing(true);
    setShowRefreshModal(true);
    setRefreshProgress({ ...syncProgress(null, sources), status: 'starting', currentMessage: 'Starting the guide update…' });
    const failed = (error) => {
      console.error('[EPG REFRESH] Error refreshing EPG data:', error);
      setRefreshProgress((prev) => ({ ...prev, status: 'complete', error: `Failed to refresh EPG data: ${error.message}` }));
      setRefreshing(false);
    };
    const startAfter = async (afterId) => {
      try {
        const response = await fetch('/api/epg/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...auth() },
          body: JSON.stringify({ force: true })
        });
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        if (mounted.current) await follow({ afterId });
      } catch (error) { failed(error); }
    };
    try {
      const { running, runs = [] } = await syncStatus();
      if (!mounted.current) return;
      const lastId = Math.max(0, running?.id ?? 0, ...runs.map((r) => r.id));
      // Only one sync runs at a time: a second one would exit without doing anything.
      if (running?.trigger === 'manual') await follow({ runId: running.id });
      else if (running) {
        await follow({
          runId: running.id,
          note: 'Waiting for the scheduled update to finish. Yours starts right after it.',
          next: () => startAfter(lastId)
        });
      } else await startAfter(lastId);
    } catch (error) { failed(error); }
  };

  // Closing the window leaves the update running; the button frees when it ends.
  const closeRefreshModal = () => {
    setShowRefreshModal(false);
    setRefreshProgress(CLOSED);
  };

  return { refreshing, showRefreshModal, refreshProgress, refreshEpgData, closeRefreshModal };
}
