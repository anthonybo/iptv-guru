import React from 'react';

export const TabButton = ({ active, onClick, label, count, loading, accentColor = 'cyan', icon }) => {
  // Map the accent name to actual Tailwind classes — kept inline so this
  // file has no implicit dependency on dynamic class names (PurgeCSS-safe).
  const palette = accentColor === 'amber'
    ? {
        activeBg: 'bg-amber-500/10',
        activeRing: 'ring-amber-400/30',
        activeText: 'text-amber-200',
        activeCount: 'text-amber-300/90',
        dot: 'bg-amber-400'
      }
    : {
        activeBg: 'bg-cyan-500/10',
        activeRing: 'ring-cyan-400/30',
        activeText: 'text-cyan-200',
        activeCount: 'text-cyan-300/90',
        dot: 'bg-cyan-400'
      };

  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-semibold uppercase tracking-[0.14em] transition ${
        active
          ? `${palette.activeBg} ring-1 ${palette.activeRing} ${palette.activeText}`
          : 'text-slate-500 hover:text-slate-300 hover:bg-slate-800/60'
      }`}
    >
      {icon && <span className={active ? palette.activeText : 'text-slate-500'}>{icon}</span>}
      <span>{label}</span>
      <span
        className={`font-mono text-[10px] tabular-nums tracking-normal ${
          active ? palette.activeCount : 'text-slate-600'
        }`}
      >
        {loading ? '—' : count}
      </span>
      {active && (
        <span className={`absolute -bottom-px left-2 right-2 h-px ${palette.dot} opacity-80`} />
      )}
    </button>
  );
};

export const LoadingState = ({ scope }) => (
  <div className="px-3 py-10 flex flex-col items-center gap-3 text-slate-400">
    <div className="relative w-10 h-10">
      <div className="absolute inset-0 rounded-full border-2 border-slate-800" />
      <div className={`absolute inset-0 rounded-full border-2 border-t-transparent animate-spin ${
        scope === 'favorites' ? 'border-amber-400' : 'border-cyan-400'
      }`} />
    </div>
    <p className="text-xs font-mono tracking-tight text-slate-500">
      {scope === 'favorites' ? 'Loading favorites…' : 'Scanning your sources…'}
    </p>
  </div>
);

export const ErrorState = ({ message }) => (
  <div className="px-4 py-10 flex flex-col items-center gap-2 text-center">
    <div className="w-10 h-10 rounded-full bg-rose-500/10 ring-1 ring-rose-500/30 flex items-center justify-center">
      <svg className="w-5 h-5 text-rose-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v3.75m0 3v.008m9-3.758a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    </div>
    <p className="text-sm text-slate-200">Couldn't load candidates</p>
    <p className="text-xs text-slate-500 max-w-sm">{message}</p>
  </div>
);

export const EmptyState = ({ scope, filtered, totalCount }) => {
  if (scope === 'favorites') {
    return (
      <div className="px-4 py-12 flex flex-col items-center gap-3 text-center">
        <div className="w-10 h-10 rounded-full bg-amber-500/10 ring-1 ring-amber-500/25 flex items-center justify-center">
          <svg className="w-5 h-5 text-amber-300/80" fill="currentColor" viewBox="0 0 24 24">
            <path d="M12 21s-7.5-4.7-9.6-9.4C1.1 8.4 3.4 5 7 5c2 0 3.8 1.1 5 2.7C13.2 6.1 15 5 17 5c3.6 0 5.9 3.4 4.6 6.6C19.5 16.3 12 21 12 21z" />
          </svg>
        </div>
        <div>
          <p className="text-sm text-slate-300">
            {filtered ? 'No favorites match that filter' : 'No favorites yet'}
          </p>
          <p className="mt-1 text-xs text-slate-500 max-w-sm">
            {filtered
              ? `Try clearing the filter — ${totalCount} favorite${totalCount === 1 ? '' : 's'} saved.`
              : 'Tap the heart on any channel in the Results tab to save it here for one-click play.'}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="px-4 py-12 flex flex-col items-center gap-3 text-center">
      <div className="w-10 h-10 rounded-full bg-slate-800/70 ring-1 ring-slate-700 flex items-center justify-center">
        <svg className="w-5 h-5 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
      </div>
      <div>
        <p className="text-sm text-slate-300">
          {filtered ? 'No rows match that filter' : 'No matching channels'}
        </p>
        <p className="mt-1 text-xs text-slate-500 max-w-sm">
          {filtered
            ? `Try clearing the filter — ${totalCount} candidate${totalCount === 1 ? '' : 's'} loaded.`
            : 'No channels in your sources match this query.'}
        </p>
      </div>
    </div>
  );
};
