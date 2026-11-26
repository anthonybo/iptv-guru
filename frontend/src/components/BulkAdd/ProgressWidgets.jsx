import React from 'react';

// ─── Progress-panel sub-components ─────────────────────────────────
// All defined at module level so they're stable references (no
// remount on each parent render). They're presentation-only — no
// state of their own except local UI affordances.

/**
 * StackedProgressBar — the headline visual at the top of the bulk-
 * add panel. Four segments side-by-side: done (emerald), failed
 * (rose), loading (cyan w/ animated stripe), queued (slate). Each
 * segment's width is proportional to its share of the total. Count
 * labels overlay each segment when it's wide enough to fit.
 *
 * Heavy treatment (h-7) on purpose — this is the "is my bulk job
 * working" answer and should be readable from 8 feet away.
 */
export const StackedProgressBar = ({ done, failed, loading, queued, total, isRunning }) => {
  const safeTotal = Math.max(total, 1);
  const pct = (n) => (n / safeTotal) * 100;
  const segments = [
    { key: 'done',    count: done,    pct: pct(done),    bg: 'bg-emerald-500',         label: 'done',    text: 'text-emerald-100' },
    { key: 'failed',  count: failed,  pct: pct(failed),  bg: 'bg-rose-500',            label: 'failed',  text: 'text-rose-100' },
    { key: 'loading', count: loading, pct: pct(loading), bg: 'bg-cyan-500 mv-refresh-stripe-light', label: 'loading', text: 'text-cyan-100', striped: true },
    { key: 'queued',  count: queued,  pct: pct(queued),  bg: 'bg-slate-700',           label: 'queued',  text: 'text-slate-300' }
  ];

  return (
    <div className="relative h-7 rounded-md overflow-hidden border border-slate-800/80 bg-slate-900/40 shadow-[inset_0_1px_2px_rgba(0,0,0,0.4)]">
      <div className="absolute inset-0 flex">
        {segments.map((seg) => (
          seg.count > 0 && (
            <div
              key={seg.key}
              className={`relative h-full ${seg.bg} transition-[width] duration-300 overflow-hidden`}
              style={{ width: `${seg.pct}%` }}
              title={`${seg.count} ${seg.label}`}
            >
              {/* Stripe overlay on the loading segment so it's
                  visibly "in motion" even when its width isn't
                  changing. */}
              {seg.striped && isRunning && (
                <div
                  aria-hidden
                  className="absolute inset-0 mv-refresh-stripe opacity-50"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(-45deg, rgba(255,255,255,0.18) 0 6px, transparent 6px 14px)',
                    backgroundSize: '20px 100%'
                  }}
                />
              )}
              {/* Inline count — only render when the segment is
                  wide enough to fit it without ellipsis. */}
              {seg.pct >= 8 && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className={`font-mono text-[11px] font-bold tabular-nums ${seg.text} drop-shadow-[0_1px_2px_rgba(0,0,0,0.4)]`}>
                    {seg.count}
                  </span>
                </div>
              )}
            </div>
          )
        ))}
      </div>
      {/* Subtle inner highlight on the top edge for depth. */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/10" />
    </div>
  );
};

/**
 * FilterChip — toggle pill in the strip below the bar. Mirrors the
 * stacked-bar segment colors so the user reads "I'm filtering by
 * the rose segment" instinctively.
 */
export const FilterChip = ({ active, onClick, label, count, tone }) => {
  const TONES = {
    slate:   { active: 'border-slate-600 bg-slate-800 text-slate-100',          rest: 'border-slate-800 bg-slate-900/40 text-slate-400 hover:text-slate-200' },
    emerald: { active: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200', rest: 'border-slate-800 bg-slate-900/40 text-emerald-300/80 hover:text-emerald-200' },
    rose:    { active: 'border-rose-500/50 bg-rose-500/15 text-rose-200',       rest: 'border-slate-800 bg-slate-900/40 text-rose-300/80 hover:text-rose-200' },
    cyan:    { active: 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200',       rest: 'border-slate-800 bg-slate-900/40 text-cyan-300/80 hover:text-cyan-200' }
  };
  const t = TONES[tone] || TONES.slate;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border font-mono text-[10px] font-bold uppercase tracking-[0.14em] transition ${
        active ? t.active : t.rest
      }`}
    >
      <span>{label}</span>
      <span className="font-mono text-[10px] tabular-nums">
        {count}
      </span>
    </button>
  );
};

/**
 * ErrorGroupCard — fingerprints identical error strings. Header
 * shows a big count badge + the error message; expanding shows the
 * list of affected source labels. Solves the original UX problem
 * (24 identical lines of unreadable red text per row → one card).
 */
export const ErrorGroupCard = ({ group, expanded, onToggle }) => {
  const count = group.sources.length;
  return (
    <div className="rounded-md border border-rose-500/30 bg-rose-500/[0.06] overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center gap-3 px-3 py-2 hover:bg-rose-500/10 transition text-left"
      >
        {/* Count badge — the dominant visual on the card. */}
        <span className="flex-shrink-0 inline-flex items-center justify-center min-w-[36px] h-7 px-2 rounded border border-rose-500/40 bg-rose-500/15 font-mono text-[11px] font-bold tabular-nums text-rose-100">
          {count}×
        </span>
        <span className="min-w-0 flex-1 font-mono text-[11px] text-rose-200 truncate">
          {group.error}
        </span>
        <svg
          className={`flex-shrink-0 w-3 h-3 text-rose-300/70 transition ${expanded ? 'rotate-90' : ''}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>
      {expanded && (
        <div className="px-3 pb-2.5 pt-1 border-t border-rose-500/20 bg-rose-500/[0.03]">
          <div className="font-mono text-[9px] uppercase tracking-[0.22em] text-rose-300/60 mb-1.5">
            Affected sources
          </div>
          <div className="flex flex-wrap gap-1.5">
            {group.sources.map((s, i) => {
              const label = s.entry.type === 'xtream'
                ? (s.entry.username || '—')
                : (s.entry.mac || '—');
              return (
                <span
                  key={i}
                  className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-rose-500/25 bg-rose-500/[0.06] text-rose-200/90"
                >
                  {label}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * HostGroup — a single host's accounts collapsed into a labeled
 * section. The header row shows host + per-host status counts; the
 * body is the list of compact source rows for that host. Default
 * expanded; can be collapsed when the user has triaged this host.
 */
export const HostGroup = ({ host, items, collapsed, onToggle, renderRow }) => {
  // Per-host aggregate counts so the header gives a glanceable
  // summary even when the body is collapsed.
  const counts = items.reduce((acc, it) => {
    const s = it.state.status;
    if (s === 'done') acc.done++;
    else if (s === 'failed') acc.failed++;
    else if (s === 'pending') acc.queued++;
    else acc.loading++;
    return acc;
  }, { done: 0, failed: 0, loading: 0, queued: 0 });

  return (
    <div className="rounded-md border border-slate-800/80 bg-slate-950 overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-center gap-2.5 px-3 py-2 bg-slate-900/40 hover:bg-slate-900/70 transition border-b border-slate-800/60 text-left"
      >
        <svg
          className={`flex-shrink-0 w-3 h-3 text-slate-500 transition ${collapsed ? '' : 'rotate-90'}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-3.5 h-3.5 text-slate-500 flex-shrink-0">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18" />
        </svg>
        <span className="font-mono text-[11.5px] text-slate-100 truncate flex-1 font-medium">
          {host}
        </span>
        <span className="flex items-center gap-2 font-mono text-[10px] tabular-nums flex-shrink-0">
          <span className="text-slate-600">{items.length} accounts</span>
          {counts.done > 0    && <span className="text-emerald-300">{counts.done}✓</span>}
          {counts.failed > 0  && <span className="text-rose-300">{counts.failed}✗</span>}
          {counts.loading > 0 && <span className="text-cyan-300">{counts.loading}⟳</span>}
          {counts.queued > 0  && <span className="text-slate-500">{counts.queued}…</span>}
        </span>
      </button>
      {!collapsed && (
        <ul className="px-2 py-2 space-y-1">
          {items.map(renderRow)}
        </ul>
      )}
    </div>
  );
};
