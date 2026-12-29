import React, { useState, useEffect, useMemo } from 'react';
import { extractLiveCounts, extractSourceName, formatElapsed, formatInt } from './Epg/refresh/messages';
import { Icon, resolveStatusKey } from './Epg/refresh/sourceStatus';
import SourceRow from './Epg/refresh/SourceRow';
import StatusStrip from './Epg/refresh/StatusStrip';
import RefreshDock from './Epg/refresh/RefreshDock';

/* ──────────────────────────────────────────────────────────────────────
 * EpgRefreshModal — Control-room status panel for EPG refresh.
 *
 * Three things this UI has to nail:
 *   1. SCROLL. The sources list is the primary content; it must fill
 *      the remaining vertical space and scroll within itself. The fix
 *      is `flex-1 min-h-0 overflow-y-auto` on the sources container —
 *      `min-h-0` is what allows a flex-1 child of a flex column to
 *      actually shrink and scroll instead of pushing siblings off.
 *   2. STATUS-FIRST. Every row's accent (tile + chip + left border)
 *      encodes its state in one glance. Mono numerics + caps labels
 *      keep the eye anchored to the data even on a 19-source list.
 *   3. LIVE. The active row pulls counts out of the rolling SSE
 *      `currentMessage` so the user sees the channel/program counters
 *      tick up in real time, not just a spinner.
 *
 * The component intentionally avoids any external chart/animation
 * library — all motion is Tailwind animate-* + CSS transitions.
 * ──────────────────────────────────────────────────────────────── */

// ─── Main component ───────────────────────────────────────────────────
const EpgRefreshModal = ({ isOpen, onClose, progress }) => {
  const [isMinimized, setIsMinimized] = useState(false);
  // Refresh-start timestamp + a per-second "now" tick. Stored as
  // useState (NOT useRef) so the value actually triggers re-renders
  // when updated. The parent renders this modal in two different
  // tree positions (with-sources vs no-sources) so refs do NOT
  // persist across that remount — useState's behavior on mount is
  // identical, but `setStartedAt` triggers the visible re-render
  // that a ref mutation wouldn't.
  const [startedAt, setStartedAt] = useState(null);
  const [now, setNow] = useState(() => Date.now());

  // CRITICAL: every hook below this point MUST run on every render —
  // including when isOpen is false. React's Rules of Hooks forbid a
  // conditional early return that sits between hook calls, otherwise
  // the hook count varies between renders and you get
  // "Rendered more hooks than during the previous render". Default
  // `progress` to an empty object so the destructure / memo bodies
  // remain safe even when the parent renders us with no props yet.
  const safeProgress = progress || {};
  const {
    sources = [],
    currentSource,
    totalSources,
    status,
    error,
    currentMessage,
    progressInfo,
    currentSourceName
  } = safeProgress;

  const liveCounts = useMemo(() => extractLiveCounts(currentMessage), [currentMessage]);

  // Capture refresh start the first time we observe an active
  // status. Stays set through 'complete' so the user can read the
  // final duration; only clears when the modal closes.
  const isActiveStatus =
    status === 'starting' || status === 'refreshing' || status === 'polling';
  useEffect(() => {
    if (!isOpen) setStartedAt(null);
    else if (isActiveStatus && startedAt === null) setStartedAt(Date.now());
  }, [isOpen, isActiveStatus, startedAt]);

  // Tick `now` every second while active so the elapsed counter
  // updates even when no SSE messages are arriving (e.g.
  // mid-download). We stop ticking on 'complete' to avoid burning
  // CPU on a dialog the user might leave open.
  useEffect(() => {
    if (!isActiveStatus) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isActiveStatus]);

  const elapsedMs = startedAt ? now - startedAt : 0;
  const elapsedStr = formatElapsed(elapsedMs);
  const showElapsed = startedAt != null;

  // Derived stats for the header + summary row. We compute these in
  // one pass so the header chip and minimized variant share the same
  // source of truth — there is exactly one "what's the count"
  // calculation in this file.
  const summary = useMemo(() => {
    let complete = 0;
    let failed = 0;
    let pending = 0;
    let refreshing = 0;
    let totalChannels = 0;
    let totalPrograms = 0;
    let enabled = 0;
    for (const s of sources) {
      if (s.enabled === false) continue;
      enabled++;
      const key = resolveStatusKey(s);
      if (key === 'complete') {
        complete++;
        totalChannels += Number(s.channels) || 0;
        totalPrograms += Number(s.programs) || 0;
      } else if (key === 'failed') failed++;
      else if (key === 'refreshing') refreshing++;
      else pending++;
    }
    const finished = complete + failed;
    return { complete, failed, pending, refreshing, enabled, finished, totalChannels, totalPrograms };
  }, [sources]);

  // ─── Safe to early-return now — all hooks have executed above ──
  if (!isOpen) return null;

  // Active-source resolution. Four signals tried in order:
  //   1. liveCounts.sourceName — parsed from THIS message
  //   2. extractSourceName(currentMessage) — covers patterns we
  //      didn't classify into a phase (e.g. raw "Downloading X...")
  //   3. sources[].status === 'refreshing' — parent state
  //   4. currentSourceName — parent's sticky last-seen name
  //
  // The double-pass on currentMessage (via liveCounts AND directly)
  // is intentional: extractLiveCounts returns null when nothing
  // numeric matches AND there's no source name, so we ALSO check
  // currentMessage independently for any embedded name we can
  // recover.
  const activeNameFromMessage =
    liveCounts?.sourceName || extractSourceName(currentMessage) || null;
  const displaySourceName =
    activeNameFromMessage ||
    sources.find((s) => s.status === 'refreshing')?.name ||
    currentSourceName ||
    null;

  // Final fallback shown in the status strip when no source name
  // can be recovered: the raw SSE message text. Better to show
  // "Downloaded 150.98 MB" verbatim than a generic ellipsis that
  // tells the user nothing about what's happening.
  const displayDetailFallback = currentMessage && currentMessage.length < 200
    ? currentMessage.replace(/^\[[^\]]+\]\s*/, '')  // strip our own bracket prefix to avoid double-rendering
    : null;

  // Find the matching row by name so we can force-highlight it as
  // active even if its stored status is still 'pending'. Name match
  // is case-insensitive + whitespace-trimmed to survive minor format
  // drift between the SSE message and the config file.
  const normaliseName = (s) => String(s || '').trim().toLowerCase();
  const activeRowKey = displaySourceName
    ? normaliseName(displaySourceName)
    : null;

  // Progress fraction. Prefer the explicit currentSource/totalSources
  // from the SSE stream when we have them; otherwise fall back to a
  // derived ratio from the sources array (some refreshes start before
  // the "Processing source X/Y" message is broadcast).
  const ratioNum = currentSource ?? summary.finished;
  const ratioDen = totalSources ?? summary.enabled;
  const ratioPct = ratioDen > 0 ? Math.min(100, Math.round((ratioNum / ratioDen) * 100)) : 0;

  const toggleMinimize = () => setIsMinimized((v) => !v);

  // ─── Minimized floating dock ────────────────────────────────────────
  if (isMinimized) {
    return (
      <RefreshDock
        status={status}
        error={error}
        toggleMinimize={toggleMinimize}
        showElapsed={showElapsed}
        elapsedStr={elapsedStr}
        ratioNum={ratioNum}
        ratioDen={ratioDen}
        ratioPct={ratioPct}
        summary={summary}
        displaySourceName={displaySourceName}
      />
    );
  }

  // ─── Full modal ────────────────────────────────────────────────────
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div
        className="bg-slate-950 border border-slate-800/80 ring-1 ring-slate-800/40 rounded-xl shadow-2xl w-full max-w-3xl flex flex-col"
        style={{ height: 'min(720px, 90vh)' }}
      >
        {/* ─── Header strip ─────────────────────────────────────────── */}
        <div className="flex-shrink-0 flex items-center h-12 px-4 border-b border-slate-800/80">
          {/* Status pip — tiny live indicator */}
          <span
            className={`w-1.5 h-1.5 rounded-full mr-3 ${
              status === 'complete' && !error
                ? 'bg-emerald-400'
                : error
                ? 'bg-rose-400'
                : 'bg-cyan-400'
            }`}
            style={
              status !== 'complete' && !error
                ? { animation: 'pulse 1.4s ease-in-out infinite' }
                : undefined
            }
          />
          <span className="font-mono text-[10.5px] uppercase tracking-[0.24em] text-slate-300">
            EPG Refresh
          </span>

          {/* Count badge */}
          {ratioDen > 0 && (
            <span className="ml-3 inline-flex items-center h-5 px-1.5 rounded bg-cyan-500/10 ring-1 ring-cyan-400/30 text-cyan-200 font-mono tabular-nums text-[10.5px]">
              {ratioNum}
              <span className="text-slate-500 mx-1">/</span>
              {ratioDen}
            </span>
          )}

          {/* Tiny status counters — at-a-glance health */}
          {sources.length > 0 && (
            <div className="hidden sm:flex items-center gap-2 ml-3 text-[10px] font-mono tracking-[0.14em] uppercase">
              {summary.complete > 0 && (
                <span className="text-emerald-300/80">{summary.complete} ok</span>
              )}
              {summary.failed > 0 && (
                <>
                  <span className="text-slate-700">·</span>
                  <span className="text-rose-300/80">{summary.failed} fail</span>
                </>
              )}
              {summary.pending > 0 && (
                <>
                  <span className="text-slate-700">·</span>
                  <span className="text-slate-500">{summary.pending} queue</span>
                </>
              )}
            </div>
          )}

          <div className="flex-1" />

          {/* Elapsed-time counter — visible from the moment the
              modal observes an active refresh status. Mono
              tabular-nums keeps width stable as digits tick. */}
          {showElapsed && (
            <span className="inline-flex items-center gap-1.5 mr-2 px-1.5 h-5 rounded bg-slate-900/60 ring-1 ring-slate-800/80 font-mono tabular-nums text-[10.5px] text-slate-300">
              <span className="text-[9.5px] uppercase tracking-[0.18em] text-slate-500">elapsed</span>
              <span className={status === 'complete' && !error ? 'text-emerald-300' : 'text-slate-100'}>
                {elapsedStr}
              </span>
            </span>
          )}

          {status !== 'complete' && (
            <button
              type="button"
              onClick={toggleMinimize}
              className="w-7 h-7 rounded-md text-slate-500 hover:text-slate-200 hover:bg-slate-800/60 transition-colors flex items-center justify-center"
              title="Minimize"
            >
              {Icon.minimize('w-4 h-4')}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-1 w-7 h-7 rounded-md text-slate-500 hover:text-slate-200 hover:bg-slate-800/60 transition-colors flex items-center justify-center"
            title={status === 'complete' ? 'Close' : 'Dismiss'}
          >
            {Icon.close('w-4 h-4')}
          </button>
        </div>

        {/* ─── Status strip (live "what's happening now") ───────────── */}
        <div className="flex-shrink-0 px-4 pt-3">
          <StatusStrip
            status={status}
            displaySourceName={displaySourceName}
            liveCounts={liveCounts}
            progressInfo={progressInfo}
            error={error}
            fallbackDetail={displayDetailFallback}
          />
        </div>

        {/* ─── Progress bar + label ─────────────────────────────────── */}
        {ratioDen > 0 && (
          <div className="flex-shrink-0 px-4 pt-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500">
                Overall progress
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-400">
                <span className={status === 'complete' && !error ? 'text-emerald-300' : 'text-cyan-200'}>
                  {ratioNum}
                </span>
                <span className="text-slate-600 mx-1">/</span>
                <span className="text-slate-300">{ratioDen}</span>
                <span className="text-slate-500 ml-1.5 text-[10px] uppercase tracking-[0.14em]">
                  sources · {ratioPct}%
                </span>
                {showElapsed && (
                  <>
                    <span className="text-slate-700 mx-2">·</span>
                    <span className="text-[10px] uppercase tracking-[0.14em] text-slate-500 mr-1">
                      elapsed
                    </span>
                    <span className={status === 'complete' && !error ? 'text-emerald-300' : 'text-slate-200'}>
                      {elapsedStr}
                    </span>
                  </>
                )}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800/80 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ease-out ${
                  status === 'complete' && !error
                    ? 'bg-gradient-to-r from-emerald-500 to-emerald-400'
                    : error
                    ? 'bg-gradient-to-r from-rose-500 to-rose-400'
                    : 'bg-gradient-to-r from-cyan-500 to-cyan-400'
                }`}
                style={{ width: `${ratioPct}%` }}
              />
            </div>
          </div>
        )}

        {/* ─── Sources label ────────────────────────────────────────── */}
        <div className="flex-shrink-0 flex items-center justify-between px-4 pt-4 pb-1.5">
          <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-500">
            Sources
            <span className="text-slate-700 mx-1.5">·</span>
            <span className="text-slate-400 tabular-nums">{sources.length}</span>
          </span>
          {summary.totalChannels > 0 && (
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500 tabular-nums">
              <span className="text-slate-300">{formatInt(summary.totalChannels)}</span>
              <span className="text-slate-500 mx-1">ch</span>
              <span className="text-slate-700">·</span>
              <span className="text-slate-300 ml-1.5">{formatInt(summary.totalPrograms)}</span>
              <span className="text-slate-500 mx-1">prog</span>
            </span>
          )}
        </div>

        {/* ─── Sources list (THE scrollable area) ───────────────────── */}
        {/* flex-1 + min-h-0 is the actual scroll-fix. Without min-h-0,
            a flex-1 child won't shrink below its content's natural
            height, which is exactly the bug we're fixing. */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4">
          {sources.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center">
              <div className="w-10 h-10 rounded-md bg-slate-800/40 ring-1 ring-slate-700/60 flex items-center justify-center mb-3">
                {Icon.spinner('w-5 h-5 text-slate-400 animate-spin')}
              </div>
              <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-500 mb-1">
                Scanning configuration
              </div>
              <div className="text-[12px] text-slate-400 max-w-sm">
                Waiting for the first source list to arrive from the backend…
              </div>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {sources.map((source, index) => {
                const isActive =
                  activeRowKey != null && normaliseName(source.name) === activeRowKey;
                return (
                  <li key={source.id || source.url || index}>
                    <SourceRow
                      source={source}
                      isActive={isActive}
                      liveCounts={isActive ? liveCounts : null}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* ─── Footer ───────────────────────────────────────────────── */}
        {status === 'complete' && (
          <div className="flex-shrink-0 flex items-center justify-between px-4 h-12 border-t border-slate-800/80">
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500 tabular-nums">
              <span className="text-emerald-300">{summary.complete}</span>
              <span className="text-slate-500 ml-1">complete</span>
              {summary.failed > 0 && (
                <>
                  <span className="text-slate-700 mx-2">·</span>
                  <span className="text-rose-300">{summary.failed}</span>
                  <span className="text-slate-500 ml-1">failed</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-emerald-500/40 bg-emerald-500/[0.06] text-emerald-200 hover:bg-emerald-500/[0.12] hover:border-emerald-400/60 transition-colors font-mono text-[10.5px] uppercase tracking-[0.18em]"
            >
              {Icon.check('w-3.5 h-3.5')}
              Done
            </button>
          </div>
        )}
        {error && status !== 'complete' && (
          <div className="flex-shrink-0 flex items-center justify-end px-4 h-12 border-t border-slate-800/80 gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-slate-700/80 bg-slate-900/40 text-slate-300 hover:bg-slate-800/60 hover:border-slate-600 transition-colors font-mono text-[10.5px] uppercase tracking-[0.18em]"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default EpgRefreshModal;
