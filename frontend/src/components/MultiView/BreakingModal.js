import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getToken, tokenNeedsRefresh, refreshAuthToken, redirectToLogin } from '../../utils/authToken';
import EventRow from './Breaking/EventRow';
import { HelperBlock, SpinnerBlock, SourceProgressRow, DotSpinner } from './Breaking/BreakingBits';
import { stripChannelNumber, formatAge } from './Breaking/breakingText';

/**
 * BreakingModal — drawer that surfaces real-time real-world events
 * (fires, police pursuits, weather emergencies, breaking news, big
 * sports moments) synthesized by the backend's LLM pipeline from
 * Reddit / Bluesky / sports-event signals, with channel hints already
 * resolved against the user's IPTV catalog.
 *
 * Each event shows:
 *   • Type icon + colour rail (fire = rose, chase = amber, sport = cyan,
 *     weather = sky, politics = violet, breaking = slate)
 *   • Title + summary + location
 *   • Up to 4 matched channels from the user's sources — clicking a
 *     channel chip plays it in multi-view via the parent's onPick.
 *   • Confidence pill (high / med / low) + source-link icon
 *
 * Refresh: cached 15 min server-side; the "↻" header button forces a
 * fresh synthesis (one extra LLM call). The "Why these?" affordance
 * pops the underlying Reddit thread permalinks for transparency.
 */
const BreakingModal = ({
  isOpen,
  onPick,
  onAfterPick,
  onStatusChange,
  autoFocusRef = null
}) => {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [meta, setMeta] = useState({ source: null, cachedAt: null, elapsedMs: null });
  const [pickingKey, setPickingKey] = useState(null);
  const [expandedEventIdx, setExpandedEventIdx] = useState(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Per-source progress streamed from the backend SSE pipeline. Each
  // source moves through 'pending' → 'loading' → 'ok' | 'err'. The
  // 'stage' captures where the pipeline is overall.
  const [stage, setStage] = useState('idle'); // idle | sources | synthesis | matching | done
  const [sourceStatus, setSourceStatus] = useState({
    reddit: { state: 'pending', count: null, ms: null, error: null },
    gdelt:  { state: 'pending', count: null, ms: null, error: null }
  });
  // Ends the running fetch: its stream and its seconds counter. Null when none runs.
  const stopRef = useRef(null);

  const headerRef = useRef(null);

  useEffect(() => {
    if (autoFocusRef) autoFocusRef.current = { focus: () => headerRef.current?.focus() };
  }, [autoFocusRef]);

  // Tracks whether we've already tried a token-refresh + reconnect for
  // the current fetch cycle, so a genuinely-dead session doesn't loop.
  const authRetriedRef = useRef(false);

  const fetchEvents = useCallback(async ({ force = false, _isAuthRetry = false } = {}) => {
    // Tear down any in-flight stream before starting a new one.
    stopRef.current?.();
    if (!_isAuthRetry) authRetriedRef.current = false;
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    setElapsedSec(0);
    setStage('sources');
    setSourceStatus({
      reddit: { state: 'pending', count: null, ms: null, error: null },
      gdelt:  { state: 'pending', count: null, ms: null, error: null }
    });

    const t0 = Date.now();
    const tick = setInterval(() => setElapsedSec(Math.floor((Date.now() - t0) / 1000)), 1000);
    let es = null;
    const stop = () => {
      clearInterval(tick);
      es?.close();
      if (stopRef.current === stop) stopRef.current = null;
    };
    stopRef.current = stop;

    // EventSource can't set an Authorization header, so the JWT rides
    // along as a query param. Proactively refresh it first if it's
    // expired or about to lapse — otherwise the stream opens, the
    // backend 401s, and the user sees a misleading "Connection lost"
    // for what is really an expired session. SSE connections are
    // long-lived, so refresh ahead of a 60s window.
    if (tokenNeedsRefresh(60)) {
      const refreshed = await refreshAuthToken();
      if (stopRef.current !== stop) return; // closed or restarted meanwhile
      if (!refreshed) {
        stop();
        setLoading(false);
        setRefreshing(false);
        redirectToLogin();
        return;
      }
    }

    const token = getToken();
    const qs = new URLSearchParams();
    if (force) qs.set('force', '1');
    if (token) qs.set('token', token);
    const url = `/api/breaking-events/stream${qs.toString() ? `?${qs.toString()}` : ''}`;

    es = new EventSource(url, { withCredentials: false });

    const finish = () => {
      stop();
      setLoading(false);
      setRefreshing(false);
    };

    const setSrc = (source, patch) => {
      setSourceStatus((prev) => ({ ...prev, [source]: { ...prev[source], ...patch } }));
    };

    es.addEventListener('cache_hit', () => {
      setStage('done');
    });
    es.addEventListener('source_start', (ev) => {
      const d = JSON.parse(ev.data);
      setSrc(d.source, { state: 'loading' });
    });
    es.addEventListener('source_ok', (ev) => {
      const d = JSON.parse(ev.data);
      setSrc(d.source, { state: 'ok', count: d.count, ms: d.ms });
    });
    es.addEventListener('source_err', (ev) => {
      const d = JSON.parse(ev.data);
      setSrc(d.source, { state: 'err', error: d.error, ms: d.ms });
    });
    es.addEventListener('synthesis_start', () => {
      setStage('synthesis');
    });
    es.addEventListener('synthesis_ok', () => {
      // synthesis done; matching is next (very fast). Stay on synthesis
      // visually because the user doesn't need a separate stage flash.
    });
    es.addEventListener('matching_start', () => setStage('matching'));
    es.addEventListener('matching_ok', () => setStage('matching'));

    es.addEventListener('cached', (ev) => {
      // Preloaded last-known still-active events from the DB — render them
      // immediately so the tab isn't blank while the live refresh runs.
      // 'complete' replaces this with the fresh set.
      const data = JSON.parse(ev.data);
      if (Array.isArray(data.events) && data.events.length > 0) {
        setEvents(data.events);
        setMeta((m) => ({ ...(m || {}), source: data.source || 'db-cache', preloaded: true }));
      }
    });

    es.addEventListener('complete', (ev) => {
      const data = JSON.parse(ev.data);
      const fresh = Array.isArray(data.events) ? data.events : [];
      // A fresh non-empty result wins. But if the refresh came back empty
      // (all web-search/feeds throttled/down), DON'T wipe the preloaded
      // cached events — keep showing the last-known active set.
      setEvents((prev) => (fresh.length > 0 ? fresh : (prev.length > 0 ? prev : fresh)));
      setMeta({
        source: fresh.length > 0 ? (data.source || null) : 'db-cache',
        cachedAt: data.cachedAt || null,
        elapsedMs: data.elapsedMs || null
      });
      setStage('done');
      finish();
    });

    es.addEventListener('error', (ev) => {
      // Two flavours: a server-emitted 'error' event with a payload,
      // OR a transport error (es.readyState === CLOSED). For the
      // transport case we'd see no `data`.
      let msg = 'Connection lost — try Refresh.';
      let serverErr = false;
      try {
        if (ev?.data) {
          const d = JSON.parse(ev.data);
          if (d?.error) { msg = d.error; serverErr = true; }
        }
      } catch (_) {}

      // A dataless transport error with the token expired is almost
      // always a 401 (EventSource can't read the response body). Try
      // a single silent refresh + reconnect before surfacing an error
      // — this is what made "Connection lost" appear every time the
      // weekly token lapsed. If refresh fails, the session is truly
      // dead → login.
      if (!serverErr && !authRetriedRef.current) {
        authRetriedRef.current = true;
        // Keep this fetch current while the token is renewed, so closing the
        // drawer meanwhile stops the reconnect too.
        es.close();
        refreshAuthToken().then((newToken) => {
          if (stopRef.current !== stop) return;
          if (newToken) {
            fetchEvents({ force, _isAuthRetry: true });
          } else {
            redirectToLogin();
          }
        });
        return;
      }

      setError(msg);
      finish();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load when the drawer opens; stop when it closes or goes away — otherwise it
  // keeps streaming in the background and holds a connection slot.
  useEffect(() => {
    if (!isOpen) return undefined;
    fetchEvents();
    return () => stopRef.current?.();
  }, [isOpen, fetchEvents]);

  // Status reporting to the dock chip.
  useEffect(() => {
    if (!onStatusChange) return;
    if (loading)        onStatusChange({ kind: 'working', text: 'Synthesizing…' });
    else if (refreshing) onStatusChange({ kind: 'working', text: 'Refreshing…' });
    else if (error)     onStatusChange({ kind: 'error', text: 'Error' });
    else if (events.length > 0) {
      const tag = meta.source === 'llm' ? 'AI' : meta.source === 'fallback' ? 'raw' : '';
      onStatusChange({ kind: 'idle', text: `${events.length} live${tag ? ` · ${tag}` : ''}` });
    } else {
      onStatusChange({ kind: 'idle', text: 'Quiet' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, refreshing, error, events.length, meta.source]);

  const handlePickChannel = useCallback(async (event, channel) => {
    if (!onPick || !channel) return;
    setPickingKey(`${event.title}::${channel.matched_hint}`);
    try {
      const ok = await onPick({
        // Full resolved-channel payload — addToMultiview needs `url`
        // and uses `sourceId` to look up auth from iptv_sources.
        id:         channel.id,
        sourceId:   channel.sourceId,
        name:       channel.name,
        url:        channel.url || null,
        logo:       channel.logo || null,
        sourceType: channel.sourceType || null,
        sourceName: channel.sourceName,
        // searchQuery is what find-alternative falls back to when the
        // stream dies. For breaking events the user already picked a
        // specific channel BRAND (KCBS, KTLA, ESPN…) and they want a
        // working variant of THAT channel — not a search for the event
        // title (which would never match an IPTV channel name).
        //
        // Normalize the brand hint by stripping channel-position
        // numbers — the LLM emits things like "KCAL 9" or "FOX 11 LA"
        // but the catalog usually has "US | CBS Los Angeles (KCAL)" or
        // "FOX LA" with the number embedded in the call letters
        // ("KCAL-9", "WFLA11") or omitted entirely. Token-based search
        // for "KCAL 9" misses every variant that doesn't have those
        // two tokens adjacent. Stripping the bare digit gives much
        // higher recall.
        searchQuery: stripChannelNumber(channel.matched_hint || channel.name)
      });
      if (ok && onAfterPick) onAfterPick();
    } finally {
      setPickingKey(null);
    }
  }, [onPick, onAfterPick]);

  if (!isOpen) return null;

  return (
    <div className="flex flex-col h-full bg-slate-950">
      {/* ─── Header ──────────────────────────────────────────────── */}
      <div className="flex-shrink-0 flex items-center justify-between gap-2 px-3 pt-3 pb-2 border-b border-slate-800/80">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500">
            Active now
          </span>
          {meta.source && (
            <span className={`px-1.5 py-px rounded-sm font-mono text-[9px] tracking-[0.06em] ${
              (meta.source === 'llm' || /grounded/.test(meta.source))
                ? 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                : 'bg-slate-800/80 text-slate-500 ring-1 ring-slate-700/40'
            }`}>
              {/grounded/.test(meta.source) ? 'AI · WEB'
                : meta.source === 'llm' ? `AI${meta.elapsedMs ? ` · ${meta.elapsedMs}ms` : ''}`
                : meta.source === 'db-cache' ? 'CACHED'
                : meta.source === 'fallback' ? 'RAW'
                : meta.source === 'empty' ? 'EMPTY'
                : 'LIVE'}
            </span>
          )}
        </div>
        <button
          ref={headerRef}
          type="button"
          onClick={() => fetchEvents({ force: true })}
          disabled={loading || refreshing}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] uppercase tracking-[0.14em] transition ${
            loading || refreshing
              ? 'bg-cyan-500/10 text-cyan-300 cursor-wait'
              : 'text-slate-400 hover:text-cyan-200 hover:bg-cyan-500/10'
          }`}
          title="Force a fresh LLM synthesis"
        >
          <svg className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 12a9 9 0 1 1 3 6.7M3 21v-6h6" />
          </svg>
          Refresh
        </button>
      </div>

      {/* ─── Body ─────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto px-2 pt-2 pb-3 [scrollbar-width:thin] [scrollbar-color:rgb(51_65_85)_transparent]">
        {loading && events.length === 0 && (
          <SpinnerBlock
            label={
              stage === 'synthesis' ? 'Synthesizing with LLM…' :
              stage === 'matching'  ? 'Matching channels…' :
              'Reading the live signals…'
            }
            elapsedSec={elapsedSec}
            sourceStatus={sourceStatus}
            stage={stage}
            hint={elapsedSec > 8 && stage === 'sources'
              ? 'Reddit + GDELT can take ~25s when rate-limited; AI web search runs in parallel. Cached 15 min after.'
              : null}
          />
        )}

        {error && (
          <div className="m-2 px-3 py-2 rounded-lg bg-rose-500/[0.06] ring-1 ring-rose-500/25 text-xs text-rose-200 font-mono">
            {error}
          </div>
        )}

        {!loading && !error && events.length === 0 && (
          <HelperBlock>
            <p className="text-slate-300">Nothing on the radar.</p>
            <p className="mt-1 text-[11px] text-slate-500">
              The synthesizer runs every 15 minutes against r/news, r/breakingnews,
              r/PublicFreakout, r/policechase, r/wildfires, r/weather and the major
              sports subs. Try Refresh to force a new pull.
            </p>
          </HelperBlock>
        )}

        {/* Background-refresh banner — shown when we already have (preloaded)
            events AND a live pull is still running, so it's clear new events
            are being searched for and will load in dynamically. */}
        {loading && events.length > 0 && (
          <div className="mb-2 px-3 py-2 rounded-lg bg-cyan-500/[0.05] ring-1 ring-cyan-500/20">
            <div className="flex items-center gap-2 text-[11px] font-mono text-cyan-300">
              <DotSpinner />
              <span>
                {stage === 'synthesis' ? 'Synthesizing new events…'
                  : stage === 'matching' ? 'Matching channels…'
                  : 'Searching live sources for new events…'}
              </span>
              <span className="ml-auto text-slate-500 tabular-nums">{elapsedSec}s</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <SourceProgressRow label="Reddit" status={sourceStatus.reddit} />
              <SourceProgressRow label="GDELT" status={sourceStatus.gdelt} />
              {sourceStatus.grounding && (
                <div className="col-span-2">
                  <SourceProgressRow label="AI Web Search" status={sourceStatus.grounding} />
                </div>
              )}
            </div>
          </div>
        )}

        {events.length > 0 && (
          <ul className="space-y-1.5">
            {events.map((event, idx) => (
              <EventRow
                key={`${idx}::${event.title}`}
                event={event}
                idx={idx}
                isExpanded={expandedEventIdx === idx}
                onToggleExpand={() => setExpandedEventIdx((curr) => (curr === idx ? null : idx))}
                onPickChannel={handlePickChannel}
                pickingKey={pickingKey}
              />
            ))}
          </ul>
        )}
      </div>

      {/* ─── Footer ───────────────────────────────────────────────── */}
      <div className="flex-shrink-0 px-3 py-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] uppercase tracking-[0.16em] text-slate-500">
        <span className="font-mono normal-case tracking-normal text-[11px] text-slate-500 truncate">
          {meta.cachedAt ? `Updated ${formatAge(meta.cachedAt)} ago` : 'Live signals · 15-min cache'}
        </span>
        <span className="flex items-center gap-1.5 flex-shrink-0">
          <kbd className="px-1 py-px rounded border border-slate-800 bg-slate-900 font-mono text-[9px] text-slate-500 normal-case tracking-normal">Esc</kbd>
          <span className="text-slate-700 normal-case tracking-normal">min</span>
        </span>
      </div>
    </div>
  );
};

export default React.memo(BreakingModal);
