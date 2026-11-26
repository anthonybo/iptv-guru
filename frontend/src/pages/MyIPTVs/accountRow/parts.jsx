import React from 'react';
import { getAccountHealth, healthDotClasses } from '../utils';

export const HealthDot = ({ source, refreshStatus, testResult }) => {
  const health = getAccountHealth(source, refreshStatus, testResult);
  return (
    <span
      className={`inline-block w-2 h-2 rounded-full shrink-0 ${healthDotClasses[health]}`}
      aria-label={health}
    />
  );
};

const accentClasses = {
  default: 'hover:text-slate-200',
  emerald: 'hover:text-emerald-300',
  amber: 'hover:text-amber-300',
  red: 'hover:text-red-300',
  blue: 'hover:text-blue-300',
};

export const ActionButton = ({ onClick, title, disabled, spinning, accent = 'default', children }) => (
  <button
    type="button"
    onClick={(e) => { e.stopPropagation(); onClick?.(e); }}
    disabled={disabled}
    title={title}
    aria-label={title}
    className={`shrink-0 p-1.5 rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed
      text-slate-500 hover:bg-slate-800/80 ${accentClasses[accent] || accentClasses.default}`}
  >
    <span className={spinning ? 'inline-block animate-spin' : undefined}>{children}</span>
  </button>
);

export const icons = {
  view: (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
    </svg>
  ),
  refresh: (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
    </svg>
  ),
  test: (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  edit: (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
    </svg>
  ),
  creds: (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
    </svg>
  ),
  trash: (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
    </svg>
  ),
  copy: (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
    </svg>
  ),
  check: (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  ),
  chevron: (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  ),
};

// Tone → text color. Same scale used by everything that surfaces a
// health / expiry / refresh signal.
export const TONE = {
  default: 'text-slate-200',
  muted:   'text-slate-500',
  warn:    'text-amber-300',
  error:   'text-red-300',
  good:    'text-emerald-300',
};

// Faint middle-dot placeholder for "no value". Reads as "this column
// exists but has nothing to say" without the visual weight of "—"
// (which a casual scan can confuse with a real value).
export const Placeholder = () => (
  <span className="text-slate-700 select-none" aria-hidden="true">·</span>
);

// Right-aligned, mono, tabular numeric cell. Used for channels /
// expires / conn — every digit lands in the same column position.
export const NumCell = ({ value, tone = 'default', title, hidden }) => (
  <div
    className={`hidden md:flex md:items-center md:justify-end font-mono text-sm tabular-nums leading-none ${TONE[tone]} ${hidden ? 'invisible' : ''}`}
    title={title}
  >
    {value || <Placeholder />}
  </div>
);

export const testPillMeta = {
  testing: { tone: 'bg-blue-500/15 border-blue-500/40 text-blue-300', dot: 'bg-blue-400 animate-pulse' },
  passed: { tone: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300', dot: 'bg-emerald-400' },
  partial: { tone: 'bg-amber-500/15 border-amber-500/40 text-amber-300', dot: 'bg-amber-400' },
  failed: { tone: 'bg-red-500/15 border-red-500/40 text-red-300', dot: 'bg-red-400' },
  error: { tone: 'bg-red-500/15 border-red-500/40 text-red-300', dot: 'bg-red-400' },
};

// Tiny EPG dot beside the channel count. Reads the bundled_epg_status at a
// glance: emerald = ok, cyan-pulse = pending, rose = failed, slate = no_url /
// never. Hovering shows the tooltip with counts.
export const EpgStatusDot = ({ bundledEpgView }) => {
  const s = bundledEpgView.status;
  const meta = {
    ok:      { color: 'bg-emerald-400', ring: 'ring-emerald-400/30', tip: `EPG OK · ${bundledEpgView.channelCount.toLocaleString()} ch · ${bundledEpgView.programCount.toLocaleString()} prog` },
    pending: { color: 'bg-cyan-400 animate-pulse', ring: 'ring-cyan-400/30', tip: 'EPG refreshing…' },
    failed:  { color: 'bg-rose-400', ring: 'ring-rose-400/30', tip: `EPG failed: ${bundledEpgView.error || 'unknown error'}` },
    no_url:  { color: 'bg-slate-600', ring: 'ring-slate-700/40', tip: 'No bundled EPG URL discovered' }
  };
  const m = meta[s] || { color: 'bg-slate-700', ring: 'ring-slate-800/40', tip: 'Provider EPG not fetched yet' };
  return (
    <span
      className={`h-2 w-2 rounded-full ${m.color} ring-2 ${m.ring}`}
      title={m.tip}
      aria-label={m.tip}
    />
  );
};
