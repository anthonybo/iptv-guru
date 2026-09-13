import React, { useEffect, useState, useMemo } from 'react';
import {
  subscribeTestRun, closeTestDrawer, openTestDrawer,
  clearTestRun, requestTestCancel, describeMovedToWorking,
  canResumeTestRun, resumeTestRun, pendingTestIds,
} from '../services/testRunStore';

/**
 * Stream-test drawer.
 *
 * Replaces a banner that could only say "18/51" with the thing the user
 * actually wants: which sources passed, which came back partial, and which
 * failed — readable while a run is still going, and from any route, because a
 * 51-source run outlasts the page you started it on.
 *
 * Slides from the right so the list underneath stays legible; a run that is
 * still going leaves a handle on the edge when closed, so it is never lost.
 */

const TABS = [
  // Processing leads, and it is the run's progress bar in list form: it holds
  // everything without a verdict yet (in flight + queued) and drains to zero.
  // "Is it finished?" becomes a number you can read instead of something you
  // infer from results trickling in.
  { key: 'processing', label: 'Processing', tone: 'text-blue-300' },
  { key: 'all',     label: 'All',     tone: 'text-slate-200' },
  { key: 'passed',  label: 'Passed',  tone: 'text-emerald-300' },
  { key: 'partial', label: 'Partial', tone: 'text-amber-300' },
  { key: 'failed',  label: 'Failed',  tone: 'text-red-300' },
];

const DOT = {
  passed:  'bg-emerald-400',
  partial: 'bg-amber-400',
  failed:  'bg-red-400',
  testing: 'bg-blue-400 animate-pulse',
  pending: 'bg-slate-600',
};

const TestRunDrawer = () => {
  const [run, setRun] = useState(null);
  const [tab, setTab] = useState('all');

  useEffect(() => subscribeTestRun(setRun), []);

  // Elapsed counters only move if something re-renders. One shared 1s tick
  // while a run is active, rather than a timer per row.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!run?.active) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [run?.active]);

  useEffect(() => {
    if (!run?.open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') closeTestDrawer(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [run?.open]);

  const ORDER = { testing: 0, pending: 1, failed: 2, partial: 3, passed: 4 };

  const rows = useMemo(() => {
    if (!run) return [];
    return run.sources.map((s) => {
      const r = run.results[s.id];
      const status = r?.status || 'pending';
      return { ...s, status, result: r, startedAt: r?.startedAt || null };
    });
  }, [run]);

  const tally = useMemo(() => {
    const t = { passed: 0, partial: 0, failed: 0, pending: 0, testing: 0 };
    rows.forEach((r) => { t[r.status] = (t[r.status] || 0) + 1; });
    t.processing = t.testing + t.pending;
    return t;
  }, [rows]);

  // Land on Processing whenever a run begins…
  useEffect(() => {
    if (run?.startedAt && run.active) setTab('processing');
  }, [run?.startedAt, run?.active]);

  // …and move off it once it empties, so the drawer ends on the results rather
  // than on a blank list. This is the moment the user asked to be able to see.
  useEffect(() => {
    if (!run) return;
    if (tab === 'processing' && !run.active && tally.processing === 0) setTab('all');
  }, [run?.active, tally.processing, tab, run]);

  if (!run || (!run.sources.length && !run.active)) return null;

  const total = run.sources.length;
  const done = tally.passed + tally.partial + tally.failed;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const visible = (tab === 'all'
    ? rows
    : tab === 'processing'
      ? rows.filter((r) => r.status === 'testing' || r.status === 'pending')
      : rows.filter((r) => r.status === tab)
  ).slice().sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9));

  // Closed mid-run: leave an edge handle rather than losing the run entirely.
  if (!run.open) {
    return (
      <button
        type="button"
        onClick={openTestDrawer}
        className="fixed right-0 top-1/3 z-40 flex items-center gap-2 rounded-l-xl border border-r-0 border-slate-700 bg-slate-900/95 py-3 pl-3 pr-2 shadow-lg backdrop-blur transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
        aria-label="Show stream test progress"
      >
        {run.active ? (
          <svg className="h-4 w-4 animate-spin text-blue-300" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        ) : (
          <span className={`h-2 w-2 rounded-full ${tally.failed ? 'bg-red-400' : 'bg-emerald-400'}`} />
        )}
        <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-200">
          {done}/{total}
        </span>
      </button>
    );
  }

  return (
    <aside
      role="complementary"
      aria-label="Stream test progress"
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[26rem] flex-col border-l border-slate-700/80 bg-slate-950/95 shadow-2xl backdrop-blur"
    >
      <div className="border-b border-slate-800 px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-100">
              {run.stopping ? 'Stopping…'
                : run.active ? 'Testing streams'
                : run.interrupted ? 'Test interrupted'
                : run.cancelled ? 'Test stopped'
                : 'Test complete'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {run.scope === 'all' ? 'All sources' : `${run.scope} sources`}
              {' · '}
              <span className="font-mono tabular-nums text-slate-300">{done}/{total}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={closeTestDrawer}
            aria-label="Close stream test panel"
            className="rounded p-1 text-slate-500 transition-colors hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {run.interrupted && !run.active && (
          <p className="mt-2 text-[11px] text-amber-300/90">
            The page reloaded mid-run, so {pendingTestIds().length} source
            {pendingTestIds().length === 1 ? '' : 's'} never returned a result.
            Results already collected are kept.
          </p>
        )}

        {run.active && (
          <p className="mt-2 truncate text-[11px] text-blue-300/90">
            {rows.filter((r) => r.status === 'testing').length === 0
              ? 'Starting…'
              : `Now testing ${rows.filter((r) => r.status === 'testing').map((r) => r.label).join(', ')}`}
          </p>
        )}

        <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ease-out ${run.active ? 'bg-blue-400/80' : 'bg-slate-500'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="flex border-b border-slate-800">
        {TABS.map((t) => {
          const n = t.key === 'all' ? total : tally[t.key] || 0;
          // A drained Processing tab is the finish line; keep it legible but
          // quiet once it is empty rather than hiding it mid-run.
          const spent = t.key === 'processing' && n === 0;
          const on = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              aria-pressed={on}
              className={[
                'flex-1 px-2 py-2.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-400',
                on ? 'bg-slate-800/60' : 'hover:bg-slate-800/30',
                spent && !on ? 'opacity-45' : '',
              ].filter(Boolean).join(' ')}
            >
              <span className={`block font-mono text-[9.5px] font-semibold uppercase tracking-[0.14em] ${on ? t.tone : 'text-slate-500'}`}>
                {t.label}
              </span>
              <span className={`mt-0.5 block font-mono text-sm font-semibold tabular-nums ${on ? t.tone : 'text-slate-400'}`}>
                {n}
              </span>
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visible.length === 0 ? (
          <p className="px-5 py-10 text-center text-xs text-slate-500">
            {tab === 'processing'
              ? (run.active ? 'Starting…' : 'Everything finished — nothing left to process.')
              : run.active ? 'Nothing in this group yet.' : `No ${tab} results.`}
          </p>
        ) : (
          <ul className="divide-y divide-slate-800/70">
            {visible.map((r) => (
              <li
                key={r.id}
                className={[
                  'flex items-start gap-3 px-5 py-2.5',
                  // The one or two sources actually being probed right now are
                  // the only thing moving; make them impossible to miss.
                  r.status === 'testing' ? 'bg-blue-500/[0.07]' : '',
                ].filter(Boolean).join(' ')}
              >
                {r.status === 'testing' ? (
                  <svg className="mt-0.5 h-3 w-3 shrink-0 animate-spin text-blue-300" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                ) : (
                  <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${DOT[r.status] || DOT.pending}`} />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-slate-200">{r.label}</p>
                  <p className="truncate text-[11px] text-slate-500">{r.host}</p>
                  {r.result?.error && r.status === 'failed' && (
                    <p className="mt-0.5 truncate text-[11px] text-red-300/80">{r.result.error}</p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  {r.status === 'testing' ? (
                    <>
                      <p className="font-mono text-[11px] font-semibold tabular-nums text-blue-300">
                        {r.startedAt ? `${Math.max(0, Math.round((Date.now() - r.startedAt) / 1000))}s` : '…'}
                      </p>
                      <p className="font-mono text-[10px] text-slate-500">5 streams</p>
                    </>
                  ) : r.result ? (
                    <>
                      <p className="font-mono text-[11px] font-semibold tabular-nums text-slate-300">
                        {r.result.passed ?? 0}/{r.result.tested ?? 0}
                      </p>
                      {r.result.resolution && (
                        <p className="font-mono text-[10px] text-slate-500">{r.result.resolution}</p>
                      )}
                    </>
                  ) : (
                    <p className="font-mono text-[10px] uppercase tracking-wider text-slate-600">
                      {run.active ? 'queued' : 'not tested'}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-slate-800 px-5 py-3">
        <p className="text-[11px] text-slate-500">
          {run.active ? (
            <>
              2 at a time · up to 35s each
              {tally.pending > 0 && (
                <> · <span className="font-mono tabular-nums">{tally.pending}</span> queued</>
              )}
            </>
          ) : (
            describeMovedToWorking(run.movedToWorking) || 'No sources changed bucket'
          )}
        </p>
        <div className="flex items-center gap-2">
        {run.active ? (
          <button
            type="button"
            onClick={requestTestCancel}
            disabled={run.stopping}
            className={[
              'rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300',
              run.stopping
                ? 'cursor-not-allowed border-slate-700 bg-slate-800/60 text-slate-400'
                : 'border-rose-500/45 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25',
            ].join(' ')}
          >
            {/* Acknowledge the click immediately. The run still needs a beat to
                unwind, and an unchanged button invites repeat clicking. */}
            {run.stopping ? 'Stopping…' : 'Stop'}
          </button>
        ) : (
          <>
          {canResumeTestRun() && (
            <button
              type="button"
              onClick={resumeTestRun}
              className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
            >
              Test remaining {pendingTestIds().length}
            </button>
          )}
          <button
            type="button"
            onClick={clearTestRun}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
          >
            Dismiss
          </button>
          </>
        )}
        </div>
      </div>
    </aside>
  );
};

export default TestRunDrawer;
