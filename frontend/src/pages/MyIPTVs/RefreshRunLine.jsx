import React, { useEffect, useState } from 'react';
import { MODE_LABEL, formatSecs, runTiming } from '../../components/refreshRunFormat';

/**
 * The running source refresh, in the page's status line under the filter tabs:
 * what it refreshes, how far along it is, the step it's on, the accounts in
 * progress (click one to jump to its row), time so far and roughly how long is
 * left. Ticks every second; the run itself is polled by MyIPTVs.
 */
export default function RefreshRunLine({ run, onJumpToSource }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!run) return null;

  const { elapsed, stepElapsed, left } = runTiming(run, now);
  const current = run.current || [];
  const catalogStep = /^Rebuilding the /.test(run.step || '');

  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400" aria-live="polite">
      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-200">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" aria-hidden="true" />
        Refreshing {MODE_LABEL[run.mode]}
      </span>
      <span className="font-mono tabular-nums text-slate-300">{run.done} of {run.total}</span>
      <span className="text-slate-600">·</span>
      <span className="text-slate-300">
        {run.cancel_requested ? 'Stopping after the accounts in progress' : run.step || 'Starting'}
        {catalogStep && stepElapsed != null && (
          <span className="font-mono tabular-nums text-slate-500"> ({formatSecs(stepElapsed)})</span>
        )}
      </span>
      {current.length > 0 && (
        <>
          <span className="text-slate-600">·</span>
          <span>
            Now:{' '}
            {current.map((c, i) => (
              <React.Fragment key={c.id}>
                {i > 0 && ', '}
                <button type="button" onClick={() => onJumpToSource?.(c.id)}
                  className="text-slate-200 underline decoration-slate-600 underline-offset-2 hover:text-white hover:decoration-slate-300"
                  title="Show this account">
                  {c.host || c.name}
                </button>
              </React.Fragment>
            ))}
          </span>
        </>
      )}
      <span className="text-slate-600">·</span>
      <span className="font-mono tabular-nums">
        {formatSecs(elapsed)} so far
        {left != null ? `, about ${formatSecs(left)} left` : ', estimating time left…'}
      </span>
    </p>
  );
}
