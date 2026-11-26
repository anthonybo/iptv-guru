import React from 'react';
import { healthDotClasses } from './utils';

/** Per-server health counts (working, warning, failed, loading, unknown) for the server card header. */
const HealthSummary = ({ counts }) => {
  const entries = [
    { key: 'ok', label: 'working', tone: 'text-emerald-300' },
    { key: 'warn', label: 'warning', tone: 'text-amber-300' },
    { key: 'error', label: 'failed', tone: 'text-red-300' },
    { key: 'loading', label: 'loading', tone: 'text-blue-300' },
    { key: 'unknown', label: 'unknown', tone: 'text-slate-400' },
  ];
  const visible = entries.filter((e) => counts[e.key]);
  if (visible.length === 0) return null;
  return (
    <div className="flex items-center gap-4 text-xs">
      {visible.map((e) => (
        <span key={e.key} className={`inline-flex items-center gap-1.5 ${e.tone}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${healthDotClasses[e.key]}`} />
          <span className="tabular-nums font-semibold">{counts[e.key]}</span>
          <span className="text-[11px] uppercase tracking-[0.08em] opacity-70">{e.label}</span>
        </span>
      ))}
    </div>
  );
};

export default HealthSummary;
