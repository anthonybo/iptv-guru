import React from 'react';

/** The page's views (2026-11-25). Servers is the default; the choice is remembered. */
export const VIEWS = [
  { key: 'servers', label: 'Servers', about: 'One line per server; open one to see its accounts', icon: 'M4 6h16M4 12h16M4 18h16' },
  { key: 'map', label: 'Map', about: 'Every server as a tile, sized by what you choose, coloured by health', icon: 'M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z' },
  { key: 'split', label: 'Split', about: 'Servers on the left, the chosen server’s accounts on the right', icon: 'M3 4h18v16H3zM9 4v16' },
];

const KEY = 'myiptv:view:v1';
export const readView = () => { try { const v = localStorage.getItem(KEY); return VIEWS.some((x) => x.key === v) ? v : 'servers'; } catch { return 'servers'; } };
export const saveView = (v) => { try { localStorage.setItem(KEY, v); } catch { /* private mode */ } };

export default function ViewSwitch({ value, onChange, className = '' }) {
  return (
    <div className={`inline-flex overflow-hidden rounded-lg border border-slate-700 ${className}`} role="group" aria-label="View">
      {VIEWS.map((v) => (
        <button
          key={v.key}
          type="button"
          aria-pressed={value === v.key}
          title={v.about}
          onClick={() => onChange(v.key)}
          className={`inline-flex h-8 items-center gap-1.5 border-r border-slate-800 px-3 text-xs font-semibold last:border-r-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-400/60 ${value === v.key ? 'bg-cyan-400/10 text-cyan-200' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'}`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5" aria-hidden="true"><path d={v.icon} strokeLinejoin="round" /></svg>
          {v.label}
        </button>
      ))}
    </div>
  );
}
