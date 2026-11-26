import { useEffect, useRef, useState } from 'react';
import iptvSourcesService from '../../services/iptvSourcesService';
import { accountKey } from '../../hooks/useAccountCheck';
import { carryCheckResults } from '../../pages/MyIPTVs/carryCheckResults';
import { storeTestResults } from '../../pages/MyIPTVs/useTestResults';
import { MAX_CONCURRENT, submitEntry } from './bulkAddHelpers';

// The add run: per-row load states, the concurrency-capped queue, each row's
// progress EventSource, the server watchdog, and the bridge to the parent's
// background-loadings tracker.
export function useBulkLoadQueue({ onSourceCompleted, onAllDone, onBulkProgressChange, accountCheck }) {
  const [phase, setPhase] = useState('edit'); // 'edit' | 'running' | 'finished'
  const [entryStates, setEntryStates] = useState([]);
  // 1Hz "now" tick so elapsed timers and stall detection re-render without
  // each row owning its own interval.
  const [now, setNow] = useState(() => Date.now());
  const eventSourcesRef = useRef([]);
  // Each row's live EventSource, so the watchdog below can close the one it fails.
  const esByIdxRef = useRef({});
  const serverDownSinceRef = useRef(null);
  const completedNotifiedRef = useRef(false);
  const queueRef = useRef({ pending: [], active: 0 });

  useEffect(() => () => {
    eventSourcesRef.current.forEach((es) => {
      try { es.close(); } catch (_err) { /* ignore */ }
    });
    eventSourcesRef.current = [];
  }, []);

  // Pulse `now` once a second while any row is running so timers/stall cues
  // stay live. Stops on its own once everything is terminal.
  useEffect(() => {
    if (phase !== 'running') return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [phase]);

  const doneCount = entryStates.filter((s) => s.status === 'done').length;
  const failedCount = entryStates.filter((s) => s.status === 'failed').length;
  const activeCount = entryStates.filter((s) => s.status === 'queuing' || s.status === 'loading').length;
  const entryStatesRef = useRef(entryStates);
  entryStatesRef.current = entryStates;

  // Watchdog. A load lives in the backend's memory, so a server restart or crash
  // ends it without sending any event: the EventSource quietly reconnects and the
  // row sat on "Stalled" forever. While loads run, ask the server every 10 s when
  // it started (/api/health uptime); a load begun before that is gone. No server
  // for a minute, or no progress for 10 minutes, also ends the row as failed, so
  // it shows why and "Retry failed" can re-run it (retrying updates the source,
  // it does not duplicate it).
  useEffect(() => {
    if (activeCount === 0) return undefined;
    let cancelled = false;
    const check = async () => {
      let bootAt = null;
      try {
        const r = await fetch('/api/health', { cache: 'no-store' });
        const d = await r.json();
        bootAt = Date.parse(d.timestamp) - d.uptime * 1000;
        serverDownSinceRef.current = null;
      } catch (_err) {
        if (serverDownSinceRef.current === null) serverDownSinceRef.current = Date.now();
      }
      if (cancelled) return;
      const now = Date.now();
      const downSince = serverDownSinceRef.current;
      entryStatesRef.current.forEach((st, idx) => {
        if (st.status !== 'loading' || !st.startedAt) return;
        let error = null;
        if (bootAt && st.startedAt < bootAt - 2000) {
          error = 'The server restarted mid-load, so this import stopped. The account is fine: press Retry failed.';
        } else if (downSince && now - downSince > 60000) {
          error = 'Lost contact with the server for over a minute. Press Retry failed once it is back.';
        } else if (now - (st.lastUpdatedAt || st.startedAt) > 10 * 60000) {
          error = 'No progress for 10 minutes, so this load was stopped. Press Retry failed to try again.';
        }
        if (error) finalizeEntry(idx, esByIdxRef.current[idx], { status: 'failed', error, sessionId: st.sessionId });
      });
    };
    check();
    const id = setInterval(check, 10000);
    return () => { cancelled = true; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCount > 0]);
  const waitingCount = entryStates.filter((s) => s.status === 'pending').length;
  const allTerminal = phase === 'running' && entryStates.length > 0 && activeCount === 0 && waitingCount === 0;

  useEffect(() => {
    if (allTerminal && !completedNotifiedRef.current) {
      completedNotifiedRef.current = true;
      setPhase('finished');
      if (onAllDone) onAllDone({ done: doneCount, failed: failedCount, total: entryStates.length });
      // The check already tested these accounts' streams: show that on their new rows.
      const added = entryStates.filter((s) => s.status === 'done').map((s) => s.entry);
      if (added.length) {
        iptvSourcesService.getUserSources()
          .then((sources) => storeTestResults(carryCheckResults(added, (e) => accountCheck.results[accountKey(e)], sources), 'check'))
          .catch(() => { /* the rows just stay untested */ });
      }
    }
  }, [allTerminal, doneCount, failedCount, entryStates.length, onAllDone]);

  // Bridge bulk-add state into the parent's background-loadings tracker so:
  //   1) the floating progress bubble at the bottom-right of the app
  //      appears while a bulk-add is in flight,
  //   2) the parent keeps the modal mounted (under the
  //      `backgroundLoadings.size > 0` condition) when the user clicks X,
  //   3) closing the modal therefore doesn't kill in-flight EventSources
  //      OR drop the queue — the loop keeps pumping the remaining queued
  //      sources because BulkAddSources stays alive.
  // Without this, closing the modal mid-bulk silently discarded the queue
  // (only the 2 in-flight sources finished; the other 34 evaporated).
  //
  // The callback is stashed in a ref so the effect's dep array only
  // contains the actual data values. Including the callback prop
  // directly caused an infinite render loop: parent passes a fresh
  // arrow on every render → effect re-fires → effect calls back into
  // parent → parent re-renders → new arrow → loop. Reading via ref
  // makes the effect insensitive to callback identity changes.
  const onBulkProgressChangeRef = useRef(onBulkProgressChange);
  useEffect(() => {
    onBulkProgressChangeRef.current = onBulkProgressChange;
  }, [onBulkProgressChange]);

  useEffect(() => {
    const cb = onBulkProgressChangeRef.current;
    if (!cb) return;
    const isActive = phase === 'running' && entryStates.length > 0;
    cb({
      isActive,
      phase,
      total: entryStates.length,
      done: doneCount,
      failed: failedCount,
      loading: activeCount,
      queued: waitingCount,
    });
  }, [phase, entryStates.length, doneCount, failedCount, activeCount, waitingCount]);

  const updateEntry = (idx, patch) => {
    setEntryStates((prev) => {
      if (!prev[idx]) return prev;
      const current = prev[idx];
      // "Meaningful" = user-visible change; bumps lastUpdatedAt so stall detection
      // resets. Heartbeat-only events (no stage/progress/message/count change)
      // don't reset the clock.
      const meaningful =
        (patch.status !== undefined && patch.status !== current.status)
        || (patch.stage !== undefined && patch.stage !== current.stage)
        || (patch.message !== undefined && patch.message !== current.message)
        || (patch.progress !== undefined && patch.progress !== current.progress)
        || (patch.channelCount !== undefined && patch.channelCount !== current.channelCount);
      const next = prev.slice();
      next[idx] = {
        ...current,
        ...patch,
        ...(meaningful ? { lastUpdatedAt: Date.now() } : {}),
      };
      return next;
    });
  };

  const finalizeEntry = (idx, es, patch) => {
    try { es.close(); } catch (_err) { /* ignore */ }
    eventSourcesRef.current = eventSourcesRef.current.filter((x) => x !== es);
    updateEntry(idx, patch);
    if (patch.status === 'done' && patch.sessionId && onSourceCompleted) {
      try { onSourceCompleted(patch.sessionId); } catch (_err) { /* ignore */ }
    }
    releaseSlot();
  };

  const releaseSlot = () => {
    queueRef.current.active = Math.max(0, queueRef.current.active - 1);
    pumpQueue();
  };

  const pumpQueue = () => {
    while (
      queueRef.current.active < MAX_CONCURRENT
      && queueRef.current.pending.length > 0
    ) {
      const next = queueRef.current.pending.shift();
      queueRef.current.active += 1;
      // Fire-and-forget; startEntry handles its own error path and calls releaseSlot.
      startEntry(next.idx, next.entry);
    }
  };

  const startEntry = async (idx, entry) => {
    const startedAt = Date.now();
    // Stamp startedAt via a direct state merge so stall/elapsed math has a
    // baseline even before the first SSE event lands.
    setEntryStates((prev) => {
      if (!prev[idx]) return prev;
      const next = prev.slice();
      next[idx] = { ...next[idx], startedAt, lastUpdatedAt: startedAt };
      return next;
    });
    updateEntry(idx, { status: 'queuing', message: 'Creating session…' });
    try {
      const sessionId = await submitEntry(entry);
      updateEntry(idx, { status: 'loading', sessionId, message: 'Load started', progress: 1 });
      subscribeProgress(idx, sessionId);
    } catch (err) {
      updateEntry(idx, {
        status: 'failed',
        error: err?.response?.data?.error || err?.message || 'Unknown error',
      });
      releaseSlot();
    }
  };

  const subscribeProgress = (idx, sessionId) => {
    let es;
    try {
      es = new EventSource(`/api/stream-updates/${sessionId}`);
    } catch (_err) {
      updateEntry(idx, { status: 'failed', error: 'EventSource unsupported' });
      return;
    }
    eventSourcesRef.current.push(es);
    esByIdxRef.current[idx] = es;

    const safeParse = (raw) => {
      try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
    };

    // Backend emits events through a mix of code paths:
    //   - detailedProgressService.js emits `percentage` (not `progress`)
    //   - some paths write `event: <type>\n` (named); the legacy sendSSEUpdate
    //     in sseUtils.js writes ONLY `data: ...\n\n` (unnamed)
    // Unnamed frames only fire onmessage, so we can't rely on addEventListener
    // for `complete`/`error` — onmessage has to be the canonical router.
    const getProgressNumber = (data) => {
      if (typeof data?.progress === 'number') return data.progress;
      if (typeof data?.percentage === 'number') return data.percentage;
      return null;
    };

    const applyProgress = (data) => {
      const patch = {};
      const n = getProgressNumber(data);
      if (n !== null) patch.progress = Math.max(0, n);
      if (typeof data.stage === 'string') patch.stage = data.stage;
      if (typeof data.message === 'string') patch.message = data.message;
      const nextChannelCount = data.channelCount ?? data.totalChannels;
      if (typeof nextChannelCount === 'number' && nextChannelCount > 0) patch.channelCount = nextChannelCount;
      if (Object.keys(patch).length > 0) updateEntry(idx, patch);
    };

    const handleComplete = (data) => {
      const n = getProgressNumber(data);
      finalizeEntry(idx, es, {
        status: 'done',
        progress: n !== null ? Math.max(n, 100) : 100,
        stage: 'complete',
        message: data.message || 'Complete',
        channelCount: data.channelCount || data.totalChannels,
        sessionId,
      });
    };

    const handleErrorEvent = (data) => {
      finalizeEntry(idx, es, {
        status: 'failed',
        error: data.message || data.error || 'Load failed',
        sessionId,
      });
    };

    const handleChannelsAvailable = (data) => {
      const channels = data.channelCount || data.totalChannels;
      updateEntry(idx, {
        stage: 'channels_loaded',
        ...(typeof channels === 'number' && channels > 0 ? { channelCount: channels } : {}),
        progress: Math.max(getProgressNumber(data) ?? 30, 30),
        message: channels ? `${channels.toLocaleString()} channels loaded` : 'Channels loaded',
      });
    };

    const routeByType = (data) => {
      const type = data?.type;
      if (type === 'complete') { handleComplete(data); return; }
      if (type === 'error') { handleErrorEvent(data); return; }
      if (type === 'channels_available' || type === 'channels-available') { handleChannelsAvailable(data); return; }
      // Fall through: everything else (progress, heartbeat, message, stage-only frames)
      // gets applied as a progress update if it carries any useful fields.
      applyProgress(data);
    };

    // onmessage catches unnamed SSE frames (the legacy broadcast path).
    es.onmessage = (e) => routeByType(safeParse(e.data));
    // Named listeners catch the direct-write paths that DO set event: <type>.
    es.addEventListener('progress', (e) => applyProgress(safeParse(e.data)));
    es.addEventListener('channels_available', (e) => handleChannelsAvailable(safeParse(e.data)));
    es.addEventListener('channels-available', (e) => handleChannelsAvailable(safeParse(e.data)));
    es.addEventListener('complete', (e) => handleComplete(safeParse(e.data)));
    // 'error' fires both for a server `event: error` frame (a MessageEvent with
    // data) and for connection drops (a plain Event, no data). Only the first is
    // a load failure: on a drop the backend keeps loading, EventSource
    // reconnects, and the /api/health watchdog covers a server that is gone.
    es.addEventListener('error', (e) => {
      if (typeof e?.data !== 'string' || e.data === '') return;
      handleErrorEvent(safeParse(e.data));
    });
  };

  return {
    phase, setPhase, entryStates, setEntryStates, now,
    eventSourcesRef, completedNotifiedRef, queueRef,
    doneCount, failedCount, activeCount, waitingCount,
    pumpQueue,
  };
}
