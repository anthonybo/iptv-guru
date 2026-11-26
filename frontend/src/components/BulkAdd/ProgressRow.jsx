import React from 'react';
import { describeEntry } from '../../utils/bulkSourceParser';
import { STALL_HARD_MS, formatElapsed, stageLabel } from './bulkAddHelpers';

// ── Compact single-row renderer (~32px tall) ─────────────────────
// Replaces the old card-per-source layout. Each row is one
// operational line with: status dot · type chip · username ·
// inline progress bar · numeric column · status pill. Density:
// 12-15 rows visible at modal default size, ~30 with a tall window.
export const renderProgressRow = (state, idx, now) => {
  const pct = typeof state.progress === 'number' ? Math.min(100, Math.max(0, state.progress)) : 0;
  const active = state.status === 'queuing' || state.status === 'loading';
  const terminal = state.status === 'done' || state.status === 'failed';
  const elapsed = state.startedAt
    ? (terminal && state.lastUpdatedAt ? state.lastUpdatedAt - state.startedAt : now - state.startedAt)
    : 0;
  const sinceUpdate = state.lastUpdatedAt ? now - state.lastUpdatedAt : 0;
  const stalledHard = active && sinceUpdate >= STALL_HARD_MS;
  const stageText = state.status === 'done'
    ? 'Done'
    : state.status === 'failed'
      ? (state.error === 'Cancelled before start' ? 'Cancelled' : 'Failed')
      : stageLabel(state);

  const isInDbPhase = (state.stage === 'persisting' || state.stage === 'finalizing');

  // Pull the "saved / total" numbers out of the persisting-phase
  // message ("Saving channels to database… 500 / 8,238 (39%)").
  // The numbers are what the user actually wants to see during
  // this slow phase — without them the row sits at "97%" for
  // minutes and feels frozen. Declared BEFORE barWidth because
  // barWidth uses it (TDZ issue otherwise).
  let saveProgress = null;
  if (isInDbPhase && state.message) {
    const m = state.message.match(/([\d,]+)\s*\/\s*([\d,]+)\s*(?:\(\s*(\d+)\s*%\s*\))?/);
    if (m) {
      const saved = parseInt(m[1].replace(/,/g, ''), 10);
      const total = parseInt(m[2].replace(/,/g, ''), 10);
      const innerPct = m[3] != null ? parseInt(m[3], 10)
                                     : (total > 0 ? Math.round((saved / total) * 100) : 0);
      if (Number.isFinite(saved) && Number.isFinite(total) && total > 0) {
        saveProgress = { saved, total, pct: innerPct };
      }
    }
  }

  // Inline progress fill — colored bar that sits BEHIND the row
  // content, not above/below.
  //
  // The pipeline's outer `pct` advances through milestones
  // (fetched=10, parsed=40, persisting=97, complete=100) so it
  // would freeze at 97% for the entire 5-minute INSERT loop —
  // visually indistinguishable from a frozen row. During the
  // persisting phase we use the INNER save-phase % instead so
  // the bar fills smoothly 0→100% as channels land in the DB.
  // The user sees real motion proportional to the actual work
  // remaining, which is the bulk of the wall-clock time anyway.
  const barWidth = state.status === 'done' ? 100
    : state.status === 'failed' ? 0
    : (saveProgress ? saveProgress.pct : pct);

  const trackBg = state.status === 'done' ? 'bg-emerald-500/10'
    : state.status === 'failed' ? 'bg-rose-500/10'
    : stalledHard ? 'bg-amber-500/10'
    : 'bg-slate-900/60';
  const fillBg = state.status === 'done' ? 'bg-emerald-500/25'
    : state.status === 'failed' ? 'bg-rose-500/20'
    : 'bg-cyan-500/15';

  const dotBg = state.status === 'done' ? 'bg-emerald-400'
    : state.status === 'failed' ? 'bg-rose-400'
    : active ? 'bg-cyan-400'
    : 'bg-slate-600';

  const typeChip = state.entry.type === 'xtream'
    ? 'text-sky-300 border-sky-500/30 bg-sky-500/[0.08]'
    : 'text-violet-300 border-violet-500/30 bg-violet-500/[0.08]';

  const statusText = state.status === 'done' ? 'text-emerald-300'
    : state.status === 'failed' ? 'text-rose-300'
    : active ? 'text-cyan-200'
    : 'text-slate-500';

  // Label — just the username for xtream (host is in the group
  // header) or the MAC for stalker. describeEntry returns the
  // host-included version; we strip the host since it's redundant
  // when grouped.
  const label = state.entry.type === 'xtream'
    ? (state.entry.username || describeEntry(state.entry))
    : (state.entry.mac || describeEntry(state.entry));

  return (
    <li key={idx} className="group">
      <div className={`relative flex items-center gap-2 h-9 px-3 rounded-md border border-slate-800/80 ${trackBg} overflow-hidden`}>
        {/* Inline progress fill — sits BEHIND the content. */}
        <div
          aria-hidden
          className={`absolute inset-y-0 left-0 ${fillBg} transition-[width] duration-300`}
          style={{ width: `${barWidth}%` }}
        />
        {/* Animated stripe overlay during the slow DB save step,
            so the user can distinguish "downloading channels" from
            "writing to the DB" at a glance. */}
        {active && isInDbPhase && (
          <div
            aria-hidden
            className="absolute inset-y-0 pointer-events-none opacity-30 mv-refresh-stripe"
            style={{
              left: 0,
              width: `${barWidth}%`,
              backgroundImage:
                'repeating-linear-gradient(-45deg, rgba(34,211,238,0.45) 0 8px, transparent 8px 16px)',
              backgroundSize: '24px 100%'
            }}
          />
        )}

        {/* All content rides above the fill. */}
        <span className={`relative z-10 flex-shrink-0 w-1.5 h-1.5 rounded-full ${dotBg}`}>
          {active && (
            <span className="absolute inset-0 rounded-full bg-cyan-400 opacity-60 animate-ping" />
          )}
        </span>

        <span className={`relative z-10 flex-shrink-0 inline-flex items-center px-1.5 py-0.5 rounded border font-mono text-[9px] font-bold uppercase tracking-[0.14em] ${typeChip}`}>
          {state.entry.type === 'xtream' ? 'XTR' : 'STK'}
        </span>

        <span className="relative z-10 min-w-0 flex-1 font-mono text-[11.5px] text-slate-100 truncate">
          {label}
        </span>

        {/* Right-aligned numeric column. During the persisting
            (DB save) phase, the channel count is replaced with
            a live "saved / total" display so the user can watch
            progress climb instead of staring at a static total.
            Order: channels · pct · elapsed. */}
        <span className="relative z-10 hidden sm:flex items-center gap-2.5 font-mono text-[10.5px] tabular-nums text-slate-400 flex-shrink-0">
          {saveProgress ? (
            // Persisting phase — show live per-batch progress.
            // saved/total replaces the static channel count, and
            // the percentage shown is the INNER save-phase pct
            // (not the outer 97-99% pipeline band) so it climbs
            // 0→100 visibly during the long INSERT loop.
            <span
              title={`Saved ${saveProgress.saved.toLocaleString()} of ${saveProgress.total.toLocaleString()} channels (${saveProgress.pct}%)`}
              className="inline-flex items-baseline gap-1"
            >
              <span className="text-cyan-200">{saveProgress.saved.toLocaleString()}</span>
              <span className="text-slate-600">/</span>
              <span>{saveProgress.total.toLocaleString()}</span>
              <span className="text-slate-600 ml-0.5">ch</span>
            </span>
          ) : (
            state.channelCount > 0 && state.status !== 'failed' && (
              <span title={`${state.channelCount.toLocaleString()} channels`}>
                {state.channelCount.toLocaleString()}<span className="text-slate-600 ml-0.5">ch</span>
              </span>
            )
          )}
          {active && (saveProgress
            ? (
              <span title={`${saveProgress.pct}% saved`} className="text-cyan-200">
                {saveProgress.pct}%
              </span>
            )
            : (typeof state.progress === 'number' && (
              <span title={`${Math.round(pct)}%`} className="text-cyan-200">
                {Math.round(pct)}%
              </span>
            ))
          )}
          {(active || terminal) && state.startedAt && (
            <span title={`elapsed ${formatElapsed(elapsed)}`} className="text-slate-500">
              {formatElapsed(elapsed)}
            </span>
          )}
        </span>

        <span className={`relative z-10 flex-shrink-0 font-mono text-[10px] font-bold uppercase tracking-[0.14em] ${statusText}`}>
          {stalledHard && active ? 'Stalled' : stageText}
        </span>
      </div>

      {/* Per-row error message — only shown when status is failed
          AND the error isn't already represented in the error-
          fingerprint card above. Currently we always show it
          inline for symmetry; the group card is the bird's-eye
          summary, the row is the per-source detail. */}
      {state.status === 'failed' && state.error && state.error !== 'Cancelled before start' && (
        <div className="mt-1 px-3 text-[10.5px] font-mono text-rose-400/80 truncate" title={state.error}>
          ↳ {state.error}
        </div>
      )}
    </li>
  );
};
