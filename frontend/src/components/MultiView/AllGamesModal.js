import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { ensureFontsLoaded, FONT_DISPLAY, FONT_BODY, FONT_MONO } from './slateFonts';
import { getToken, statusKindOf, localDateString, reduceSearchProgress } from './slateData';
import SlateFilters from './AllGames/SlateFilters';
import SlateEventRow from './AllGames/SlateEventRow';

/**
 * All-Games-Today modal.
 *
 * Lists every event whose start time falls on the user's local calendar
 * date — live, scheduled, AND finished. Each row carries the same data
 * the ticker would produce on click (event_id + team names + sport),
 * so picking a row exercises the exact ticker-click pipeline (search,
 * score, ffprobe, swap into multi-view) regardless of whether the
 * event is currently live. Useful for testing search/scoring changes
 * outside a live window.
 *
 * Visual direction: a sports broadcast scoreboard. Each event is a
 * "card" with a colored sport-of-the-row left rail + a stacked
 * SPORT/LEAGUE badge in the league's brand color. Status pill uses
 * broadcast conventions — LIVE pulses in TV-on-air red, scores render
 * in scoreboard yellow Geist Mono. The modal injects its own Google
 * Fonts (Anton + DM Sans + JetBrains Mono) on mount so the parent
 * doesn't need to know about it.
 */

const AllGamesModal = ({ isOpen, onPick, onPickBroadcaster, onAfterPick, onStatusChange }) => {
  const [events, setEvents] = useState([]);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // The Play / chip click currently in flight. Stored as
  // { id, controller } so the same state slot covers both the
  // row-level Play and the per-chip broadcaster pick — only one of
  // either type runs at once. Cancel button calls controller.abort()
  // which propagates to the backend search-channel route via 'close'.
  const [picking, setPicking] = useState(null); // { id, controller, kind: 'event' | 'broadcaster' } | null
  // Live progress of the row-level Play search, and its outcome once done
  // (kept until dismissed or the next Play). See reduceSearchProgress.
  const [searchProgress, setSearchProgress] = useState(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [statusFilter, setStatusFilter] = useState('all'); // all | live | scheduled | final
  const [sportFilter, setSportFilter] = useState('all');
  // Free-form search across team / league / sport / broadcaster.
  // Cleared every time the modal reopens so a stale query from a
  // previous session doesn't hide today's events.
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef(null);
  const today = localDateString();

  useEffect(() => { ensureFontsLoaded(); }, []);

  // `forceScores` (set by the REFRESH button) first triggers an
  // immediate server-side scores + is_live update, then re-queries.
  // Without it the button only re-read the same stale DB rows, so a
  // game that had just gone live (or a non-ESPN-sourced game the
  // background poll can't flip) would never show as LIVE on demand.
  const fetchEvents = useCallback(async (forceScores = false) => {
    const token = getToken();
    if (!token) {
      setError('Authentication required');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (forceScores) {
        // Best-effort — if the scores refresh fails we still re-query
        // so the user at least gets the latest stored data.
        try {
          await fetch('/api/live-events/refresh-scores', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` }
          });
        } catch (scoreErr) {
          console.warn('[AllGamesModal] force scores refresh failed', scoreErr);
        }
      }
      const resp = await fetch(`/api/live-events/today?date=${today}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
      }
      setEvents(data.events || []);
      setAiEnabled(Boolean(data.aiEnabled));
    } catch (err) {
      console.error('[AllGamesModal] fetch failed', err);
      setError(err.message || 'Failed to load events');
    } finally {
      setLoading(false);
    }
  }, [today]);

  useEffect(() => {
    if (isOpen) fetchEvents();
  }, [isOpen, fetchEvents]);

  // Reset the query + auto-focus the search box when the modal opens.
  // Without the reset the previous session's filter would silently
  // hide today's events. The 60ms delay lets the modal finish mounting
  // before the focus call so it doesn't get stolen by a sibling.
  useEffect(() => {
    if (!isOpen) return undefined;
    setSearchQuery('');
    const t = setTimeout(() => searchInputRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [isOpen]);

  // Sport list for the filter chips, derived from the loaded events so
  // the user only sees options that exist today.
  const sportOptions = useMemo(() => {
    const sports = new Set(events.map((e) => e.sport_type).filter(Boolean));
    return ['all', ...Array.from(sports).sort()];
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    // Tokenise the query so "lakers warriors" matches an event with
    // both names anywhere in the searchable text — order-independent.
    // Each token must hit somewhere; an unmatched token rejects.
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    return events.filter((e) => {
      if (sportFilter !== 'all' && e.sport_type !== sportFilter) return false;
      if (statusFilter !== 'all' && statusKindOf(e) !== statusFilter) return false;
      if (tokens.length === 0) return true;
      // Concatenate every searchable field once per row — cheaper than
      // per-token-per-field iteration on 200+ events.
      const haystack = [
        e.away_team,
        e.home_team,
        e.league_name,
        e.sport_type,
        e.event_name,
        ...(Array.isArray(e.broadcasts) ? e.broadcasts : [])
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }, [events, statusFilter, sportFilter, searchQuery]);

  // Counts for the status filter pills — show "Live (3) Scheduled (12)
  // Final (8)" so the user knows whether scrolling is worth it.
  const counts = useMemo(() => {
    const out = { all: events.length, live: 0, scheduled: 0, final: 0 };
    for (const e of events) out[statusKindOf(e)] += 1;
    return out;
  }, [events]);

  const handlePick = useCallback(async (event) => {
    if (picking) return;
    const controller = new AbortController();
    const eventId = event.event_id;
    setPicking({ id: eventId, controller, kind: 'event' });
    setSearchProgress({ eventId, startedAt: Date.now(), step: 'starting', batch: 0, maxBatches: null, tested: 0, probing: null, position: 0, batchTotal: 0 });
    const onProgress = (msg) =>
      setSearchProgress((p) => (p && p.eventId === eventId && !p.result ? reduceSearchProgress(p, msg) : p));
    try {
      const result = await Promise.resolve(onPick && onPick(event, controller.signal, onProgress));
      const outcome = result && typeof result === 'object' ? result : { success: Boolean(result) };
      setSearchProgress((p) => (p && p.eventId === eventId ? { ...p, finishedAt: Date.now(), result: outcome } : p));
      // Minimize only when a stream was added; a failure stays on screen.
      if (outcome.success) onAfterPick?.();
    } finally {
      setPicking(null);
    }
  }, [picking, onPick, onAfterPick]);

  // One-second clock for the elapsed / time-left readout while searching.
  useEffect(() => {
    if (picking?.kind !== 'event') return undefined;
    setNowTick(Date.now());
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [picking]);

  // Click on a broadcaster chip → brand-mode search for that channel.
  // Same pipeline as the Coverage modal's per-row Test button. The
  // chip's eventId+code combo identifies which one is loading so we
  // can spinner just that pill.
  const handlePickBroadcaster = useCallback(async (eventId, code) => {
    if (picking || !onPickBroadcaster) return;
    const key = `${eventId}::${code}`;
    const controller = new AbortController();
    setPicking({ id: key, controller, kind: 'broadcaster' });
    try {
      await Promise.resolve(onPickBroadcaster(code, controller.signal));
    } finally {
      setPicking(null);
    }
  }, [picking, onPickBroadcaster]);

  const handleCancel = useCallback(() => {
    if (picking?.controller) {
      console.log(`[AllGames] Cancel clicked (kind=${picking.kind}, id=${picking.id})`);
      picking.controller.abort();
    } else {
      console.warn('[AllGames] Cancel clicked but no controller in flight');
    }
  }, [picking]);

  // Report live status to the dock chip. Don't depend on
  // `onStatusChange` — it's an inline arrow whose identity changes
  // every render, which would loop with the setStatus side-effect.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!onStatusChange) return;
    if (loading) onStatusChange({ kind: 'working', text: 'Loading slate…' });
    else if (error) onStatusChange({ kind: 'error', text: 'Error' });
    else {
      const live = events.filter((e) => statusKindOf(e) === 'live').length;
      const total = events.length;
      onStatusChange({
        kind: 'idle',
        text: live > 0 ? `${live} live · ${total} today` : `${total} today`
      });
    }
  }, [loading, error, events]);

  if (!isOpen) return null;

  return (
    <div
      className="flex-1 min-h-0 flex flex-col relative"
      style={{
        background: 'linear-gradient(180deg, #0d1119 0%, #0a0d14 100%)',
        fontFamily: FONT_BODY
      }}
    >
      {/* Subtle scanline texture overlay — broadcast CRT vibe.
          Pointer-events:none so it never interferes. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(255,255,255,0.012) 0px, rgba(255,255,255,0.012) 1px, transparent 1px, transparent 3px)',
          mixBlendMode: 'overlay'
        }}
      />

      <SlateFilters
        today={today}
        aiEnabled={aiEnabled}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        searchInputRef={searchInputRef}
        shownCount={filteredEvents.length}
        totalCount={events.length}
        counts={counts}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        sportOptions={sportOptions}
        sportFilter={sportFilter}
        setSportFilter={setSportFilter}
        loading={loading}
        fetchEvents={fetchEvents}
      />

      {/* ── BODY ────────────────────────────────────────────────── */}
      <div className="relative flex-1 overflow-y-auto">
        {error && (
          <div
            className="m-5 p-4 text-sm"
            style={{
              fontFamily: FONT_BODY,
              color: '#fecaca',
              background: 'rgba(239,68,68,0.08)',
              border: '1px solid rgba(239,68,68,0.4)',
              borderLeft: '4px solid #ef4444',
              borderRadius: '2px'
            }}
          >
            <strong style={{ fontFamily: FONT_DISPLAY, letterSpacing: '0.1em', fontSize: '12px' }}>ERROR&nbsp;&nbsp;</strong>
            {error}
          </div>
        )}

        {!error && loading && events.length === 0 && (
          <div className="text-center py-16" style={{ color: '#64748b' }}>
            <svg
              className="animate-spin w-8 h-8 mx-auto mb-3"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth={2}
              style={{ color: '#7dd3fc' }}
            >
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
            </svg>
            <p
              className="text-xs uppercase"
              style={{ fontFamily: FONT_DISPLAY, letterSpacing: '0.25em', color: '#94a3b8' }}
            >
              Loading the slate
            </p>
          </div>
        )}

        {!error && !loading && filteredEvents.length === 0 && (
          <div className="text-center py-20">
            <p
              className="text-base mb-2"
              style={{ fontFamily: FONT_DISPLAY, fontSize: '24px', letterSpacing: '0.04em', color: '#475569' }}
            >
              {events.length === 0 ? 'NO GAMES TODAY' : 'NO MATCHES'}
            </p>
            <p style={{ color: '#64748b', fontSize: '13px' }}>
              {events.length === 0
                ? 'The schedule is empty for this date.'
                : 'Adjust the filters to see more events.'}
            </p>
          </div>
        )}

        {filteredEvents.length > 0 && (
          <ul className="divide-y" style={{ borderColor: '#161b24' }}>
            {filteredEvents.map((e) => (
              <SlateEventRow
                key={e.event_id}
                e={e}
                picking={picking}
                searchProgress={searchProgress}
                nowTick={nowTick}
                onPickBroadcaster={onPickBroadcaster}
                handlePick={handlePick}
                handlePickBroadcaster={handlePickBroadcaster}
                handleCancel={handleCancel}
                onDismissProgress={() => setSearchProgress(null)}
              />
            ))}
          </ul>
        )}
      </div>

      {/* ── FOOTER ──────────────────────────────────────────────── */}
      <div
        className="relative flex-shrink-0 px-6 py-3 flex items-center justify-between gap-4"
        style={{
          borderTop: '1px solid #1f2632',
          background: 'rgba(0,0,0,0.3)'
        }}
      >
        <p
          className="text-[11px] leading-snug"
          style={{ color: '#64748b', fontFamily: FONT_BODY }}
        >
          Click PLAY on a finished game to verify the broadcaster matcher would have picked the right channel had it been live.
        </p>
        <span
          style={{
            fontFamily: FONT_MONO,
            fontSize: '10px',
            letterSpacing: '0.18em',
            color: '#475569'
          }}
        >
          {filteredEvents.length} / {events.length}{' '}
          <span style={{ color: '#334155' }}>EVENTS</span>
        </span>
      </div>
    </div>
  );
};

export default React.memo(AllGamesModal);
