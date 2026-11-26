import React from 'react';
import { copyKey } from './hooks/useCatalog';

/**
 * Selection actions (Test feeds, Add to Multi-View) and, while feeds are being
 * tested, the run's progress with Stop. Testing goes one copy at a time; an
 * account a Multi-View tile is playing from is skipped and says so.
 */
const btn = 'inline-flex items-center gap-1.5 h-8 px-3 rounded-md border font-mono text-[10px] font-bold uppercase tracking-[0.16em] transition disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50';

export default function BulkBar({ c, onAddToMultiView, adding }) {
  const { selected, rows, run } = c;
  const active = run && !run.finished && !run.stopped && !run.error;
  if (!selected.size && !run) return null;
  const chosen = rows.filter((r) => selected.has(copyKey(r)));

  if (run) {
    const pct = run.total ? Math.round(((run.done + (active ? 0.5 : 0)) / run.total) * 100) : 0;
    return (
      <div role="status" aria-live="polite" className="flex items-center gap-3 px-3 py-2 rounded-lg border border-cyan-500/35 bg-cyan-500/[0.07]">
        <span className="font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-cyan-200 whitespace-nowrap">
          {active ? 'Testing feeds' : run.error ? 'Testing stopped' : run.stopped ? 'Stopped' : 'Tested'}
        </span>
        <span className="font-mono text-[11.5px] tabular-nums text-cyan-100">{run.done} / {run.total}</span>
        <span className="flex-1 h-1.5 rounded-full bg-cyan-500/15 overflow-hidden" aria-hidden>
          <span className={`block h-full bg-cyan-400 transition-[width] duration-300 ${active ? 'animate-pulse' : ''}`} style={{ width: `${pct}%` }} />
        </span>
        <span className="text-[12px] text-cyan-100/80 truncate max-w-[340px]">
          {run.error || (active && run.current ? `${run.current.name} on ${run.current.host || run.current.sourceName}` : '')}
          {!active && !run.error && run.skipped?.length ? `${run.skipped.length} skipped: their account is playing in Multi-View` : ''}
        </span>
        {active
          ? <button type="button" onClick={c.stopTests} className={`${btn} border-slate-600 text-slate-200 hover:border-slate-400`}>Stop</button>
          : <button type="button" onClick={c.dismissRun} className={`${btn} border-slate-700 text-slate-300 hover:text-slate-100`}>Done</button>}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-cyan-500/35 bg-cyan-500/[0.07]">
      <span className="font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-cyan-200">{selected.size} selected</span>
      <button type="button" onClick={() => c.testCopies(chosen)} className={`${btn} border-cyan-500/50 bg-cyan-500/[0.1] text-cyan-100 hover:bg-cyan-500/20`}>
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></svg>
        Test feeds
      </button>
      <button type="button" disabled={adding} onClick={() => onAddToMultiView(chosen)} className={`${btn} border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500`}>
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden><rect x="3" y="4" width="8" height="7" rx="1" /><rect x="13" y="4" width="8" height="7" rx="1" /><rect x="3" y="13" width="8" height="7" rx="1" /><rect x="13" y="13" width="8" height="7" rx="1" /></svg>
        {adding ? 'Adding…' : 'Add to Multi-View'}
      </button>
      <span className="flex-1" />
      <button type="button" onClick={c.clearSelection} className={`${btn} border-transparent text-slate-400 hover:text-slate-100`}>Deselect</button>
    </div>
  );
}
