import React from 'react';
import { MAX_CONCURRENT, formatElapsed, normalizeHost } from './bulkAddHelpers';
import { ErrorGroupCard, FilterChip, HostGroup, StackedProgressBar } from './ProgressWidgets';
import { renderProgressRow } from './ProgressRow';

// The add run: headline bar and filter chips, error fingerprint cards, rows
// grouped by host, and Cancel / Retry / Add more.
const ProgressPanel = ({
  entryStates, phase, now, doneCount, failedCount, activeCount, waitingCount,
  progressFilter, setProgressFilter, collapsedHosts, expandedErrorGroups, toggleHost, toggleErrorGroup,
  handleCancelRemaining, handleRetryFailed, handleReparse,
}) => {
  // Wall-clock span across the whole batch.
  const wallClock = (() => {
    const withStart = entryStates.filter((s) => s.startedAt);
    if (withStart.length === 0) return null;
    const earliest = Math.min(...withStart.map((s) => s.startedAt));
    if (phase === 'finished') {
      const latest = Math.max(...withStart.map((s) => s.lastUpdatedAt || s.startedAt));
      return latest - earliest;
    }
    return now - earliest;
  })();

  // Group entries by normalized host so the modal reads as a list
  // of providers, not a list of 39 sources that all repeat the same
  // host string. The user previously stared at "http://mrtrb.xyz:8080"
  // 39 times — once per row.
  const buildHostGroups = (states) => {
    const groups = new Map();
    states.forEach((s, idx) => {
      const host = normalizeHost(s.entry.server) || 'unknown';
      if (!groups.has(host)) groups.set(host, []);
      groups.get(host).push({ state: s, idx });
    });
    return groups;
  };

  // Bucket failures by error message so 24 copies of "HTTP 512:
  // Unknown Error" collapse into a single card with a count badge.
  // The user lost the readable rows under 24 lines of identical
  // red text — fingerprinting + group display fixes that.
  const buildErrorGroups = (states) => {
    const groups = new Map();
    states.forEach((s) => {
      if (s.status !== 'failed' || !s.error || s.error === 'Cancelled before start') return;
      const key = s.error.trim();
      if (!groups.has(key)) {
        groups.set(key, { error: key, sources: [] });
      }
      groups.get(key).sources.push(s);
    });
    return Array.from(groups.values()).sort((a, b) => b.sources.length - a.sources.length);
  };

  const matchesFilter = (state) => {
    if (progressFilter === 'all') return true;
    if (progressFilter === 'loading') return state.status === 'queuing' || state.status === 'loading';
    if (progressFilter === 'failed') return state.status === 'failed';
    if (progressFilter === 'done') return state.status === 'done';
    if (progressFilter === 'queued') return state.status === 'pending';
    return true;
  };

  const total = entryStates.length;
  const finishedCount = doneCount + failedCount;
  const overallPct = total > 0 ? Math.round((finishedCount / total) * 100) : 0;

  // Filtered + grouped rows
  const filteredStates = entryStates.filter(matchesFilter);
  const hostGroups = buildHostGroups(filteredStates);
  const errorGroups = phase === 'edit' ? [] : buildErrorGroups(entryStates);
  const hostsSorted = Array.from(hostGroups.keys()).sort();

  const phaseLabel = phase === 'finished' ? 'Run complete' : 'Run in progress';
  const isRunning = phase === 'running';

  return (
    <section className="space-y-4">

      {/* ── STICKY HEADER ──────────────────────────────────────
          Headline visual: stacked progress bar + big mono counts.
          Sticky at the top so it stays visible while scrolling
          through the rows below. */}
      <div className="sticky top-0 z-20 -mx-5 px-5 py-3 -mt-5 mb-2 bg-slate-950 border-b border-slate-800/80 backdrop-blur">
        {/* Title row */}
        <div className="flex items-baseline justify-between gap-3 mb-2.5">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-500">
              {phaseLabel}
            </span>
            <span className="font-mono text-[10px] text-slate-700">·</span>
            <span className="font-mono text-[10px] tabular-nums text-slate-400">
              {wallClock !== null ? formatElapsed(wallClock) : '0s'}
            </span>
            {isRunning && (
              <>
                <span className="font-mono text-[10px] text-slate-700">·</span>
                <span className="font-mono text-[10px] text-slate-500">
                  Max {MAX_CONCURRENT} concurrent
                </span>
              </>
            )}
          </div>
          <div className="flex items-baseline gap-1.5 flex-shrink-0">
            <span className="text-[28px] leading-none font-bold font-mono tabular-nums text-slate-100">
              {finishedCount}
            </span>
            <span className="text-slate-600 font-mono text-base">/</span>
            <span className="font-mono tabular-nums text-slate-500 text-base">{total}</span>
          </div>
        </div>

        {/* Stacked progress bar — done | failed | loading | queued.
            The headline at-a-glance "what's the state of this job".
            Each segment colored + labeled with a count overlay
            when wide enough to fit. */}
        <StackedProgressBar
          done={doneCount}
          failed={failedCount}
          loading={activeCount}
          queued={waitingCount}
          total={total}
          isRunning={isRunning}
        />

        {/* Filter chips + summary counts. The counts here mirror
            the bar segments — they double as filter buttons. */}
        <div className="mt-3 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <FilterChip
              active={progressFilter === 'all'}
              onClick={() => setProgressFilter('all')}
              label="All"
              count={total}
              tone="slate"
            />
            {doneCount > 0 && (
              <FilterChip
                active={progressFilter === 'done'}
                onClick={() => setProgressFilter('done')}
                label="Done"
                count={doneCount}
                tone="emerald"
              />
            )}
            {failedCount > 0 && (
              <FilterChip
                active={progressFilter === 'failed'}
                onClick={() => setProgressFilter('failed')}
                label="Failed"
                count={failedCount}
                tone="rose"
              />
            )}
            {activeCount > 0 && (
              <FilterChip
                active={progressFilter === 'loading'}
                onClick={() => setProgressFilter('loading')}
                label="Loading"
                count={activeCount}
                tone="cyan"
              />
            )}
            {waitingCount > 0 && (
              <FilterChip
                active={progressFilter === 'queued'}
                onClick={() => setProgressFilter('queued')}
                label="Queued"
                count={waitingCount}
                tone="slate"
              />
            )}
          </div>

          <span className="font-mono text-[10px] tabular-nums text-slate-500">
            {overallPct}% complete
          </span>
        </div>
      </div>

      {/* ── ERROR FINGERPRINT CARDS ────────────────────────────
          Group identical errors so 24× HTTP 512s collapse to a
          single card with a big count badge + expandable affected-
          sources list. This is what the user couldn't read before:
          small red text repeating per row. Now it's one prominent
          card and the per-row clutter goes away. */}
      {errorGroups.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 px-1">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3 h-3 text-rose-300">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0 3v.008m9-3.758a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-500">
              Errors · {errorGroups.length} unique signature{errorGroups.length === 1 ? '' : 's'} across {failedCount} source{failedCount === 1 ? '' : 's'}
            </span>
          </div>
          {errorGroups.map((group, i) => (
            <ErrorGroupCard
              key={i}
              group={group}
              expanded={expandedErrorGroups.has(group.error)}
              onToggle={() => toggleErrorGroup(group.error)}
            />
          ))}
        </div>
      )}

      {/* ── HOST-GROUPED SOURCE LIST ───────────────────────────
          Sources collapsed into a per-host group. The host header
          shows the host + its in-flight stats; the rows beneath
          are the per-account progress lines. Default state is
          expanded; the user can collapse hosts they've triaged. */}
      <div className="max-h-[55vh] overflow-y-auto pr-1 space-y-3 [scrollbar-width:thin] [scrollbar-color:rgb(51_65_85)_transparent]">
        {hostsSorted.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-600">
              No sources match this filter
            </span>
            {progressFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setProgressFilter('all')}
                className="mt-3 px-3 py-1 rounded-md border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 text-xs"
              >
                Show all sources
              </button>
            )}
          </div>
        ) : (
          hostsSorted.map((host) => (
            <HostGroup
              key={host}
              host={host}
              items={hostGroups.get(host)}
              collapsed={collapsedHosts.has(host)}
              onToggle={() => toggleHost(host)}
              renderRow={(item) => renderProgressRow(item.state, item.idx, now)}
            />
          ))
        )}
      </div>

      {/* ── FOOTER ACTIONS ─────────────────────────────────────
          Sticky-style row of decisive actions. Cancel remaining
          (pending only) on the left, Retry failed (re-queues all
          failed entries) on the right. Both visually distinct
          from the rest of the UI so they don't get lost. */}
      <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-800/80">
        <div className="flex items-center gap-2">
          {waitingCount > 0 && isRunning && (
            <button
              type="button"
              onClick={handleCancelRemaining}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-700 bg-slate-900/60 hover:bg-rose-500/10 hover:border-rose-500/30 hover:text-rose-200 text-slate-300 transition"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
              <span className="font-mono text-[10.5px] font-bold uppercase tracking-[0.16em]">
                Cancel {waitingCount} queued
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {failedCount > 0 && (
            <button
              type="button"
              onClick={handleRetryFailed}
              title={`Re-queue ${failedCount} failed source${failedCount === 1 ? '' : 's'} for another attempt`}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-amber-500/40 bg-amber-500/[0.08] text-amber-200 hover:bg-amber-500/15 hover:border-amber-500/50 transition shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_0_12px_-4px_rgba(251,191,36,0.4)]"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span className="font-mono text-[10.5px] font-bold uppercase tracking-[0.16em]">
                Retry {failedCount} failed
              </span>
            </button>
          )}
          {phase === 'finished' && (
            <button
              type="button"
              onClick={handleReparse}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-emerald-500/40 bg-emerald-500/[0.08] text-emerald-200 hover:bg-emerald-500/15 hover:border-emerald-500/50 transition"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
              <span className="font-mono text-[10.5px] font-bold uppercase tracking-[0.16em]">
                Add more
              </span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
};

export default ProgressPanel;
