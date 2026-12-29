import React from 'react';

/* ────────── Subcomponents ────────── */

export const TabButton = ({ active, onClick, label, count, loading, accentColor = 'rose', icon }) => {
  const palette = accentColor === 'amber'
    ? { activeBg: 'bg-amber-500/10', activeRing: 'ring-amber-400/30', activeText: 'text-amber-200', activeCount: 'text-amber-300/90', dot: 'bg-amber-400' }
    : { activeBg: 'bg-rose-500/10',  activeRing: 'ring-rose-400/30',  activeText: 'text-rose-200',  activeCount: 'text-rose-300/90',  dot: 'bg-rose-400'  };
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
      {(count !== undefined) && (
        <span className={`font-mono text-[10px] tabular-nums tracking-normal ${active ? palette.activeCount : 'text-slate-600'}`}>
          {loading ? '—' : count}
        </span>
      )}
      {active && <span className={`absolute -bottom-px left-2 right-2 h-px ${palette.dot} opacity-80`} />}
    </button>
  );
};

export const HelperBlock = ({ children }) => (
  <div className="px-3 py-3 rounded-lg bg-slate-900/40 ring-1 ring-slate-800/70 text-xs text-slate-400 leading-relaxed">
    {children}
  </div>
);

export const SpinnerBlock = ({ label }) => (
  <div className="px-3 py-10 flex flex-col items-center gap-3 text-slate-400">
    <div className="relative w-10 h-10">
      <div className="absolute inset-0 rounded-full border-2 border-slate-800" />
      <div className="absolute inset-0 rounded-full border-2 border-t-transparent animate-spin border-rose-400" />
    </div>
    <p className="text-xs font-mono tracking-tight text-slate-500">{label}</p>
  </div>
);
