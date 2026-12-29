import React from 'react';

// ─── Atomic icons ─────────────────────────────────────────────────────
export const Icon = {
  check: (cls) => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 12.5l5 5L20 7" />
    </svg>
  ),
  x: (cls) => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
  dot: (cls) => (
    <svg className={cls} viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="12" r="3.5" />
    </svg>
  ),
  spinner: (cls) => (
    <svg className={cls} viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth={2.5} className="opacity-20" />
      <path
        d="M21 12a9 9 0 00-9-9"
        stroke="currentColor"
        strokeWidth={2.5}
        strokeLinecap="round"
      />
    </svg>
  ),
  minimize: (cls) => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14" />
    </svg>
  ),
  close: (cls) => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
  expand: (cls) => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4h4M16 4h4v4M4 16v4h4M16 20h4v-4" />
    </svg>
  ),
  chevronDown: (cls) => (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
    </svg>
  )
};

// ─── Status semantics ─────────────────────────────────────────────────
// Single source of truth for the four lifecycle states. Every visual
// element reads from this so adding a fifth state is one entry, not a
// hunt-and-replace.
export const STATUS = {
  complete: {
    label: 'COMPLETE',
    icon: Icon.check,
    tileBg: 'bg-emerald-500/10',
    tileRing: 'ring-emerald-400/30',
    tileText: 'text-emerald-300',
    chipBg: 'bg-emerald-500/8',
    chipRing: 'ring-emerald-400/30',
    chipText: 'text-emerald-200',
    borderAccent: ''
  },
  refreshing: {
    label: 'LOADING',
    icon: Icon.spinner,
    iconSpin: true,
    tileBg: 'bg-cyan-500/10',
    tileRing: 'ring-cyan-400/40',
    tileText: 'text-cyan-300',
    chipBg: 'bg-cyan-500/10',
    chipRing: 'ring-cyan-400/40',
    chipText: 'text-cyan-200',
    borderAccent: 'before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-cyan-400/80'
  },
  failed: {
    label: 'FAILED',
    icon: Icon.x,
    tileBg: 'bg-rose-500/10',
    tileRing: 'ring-rose-400/30',
    tileText: 'text-rose-300',
    chipBg: 'bg-rose-500/8',
    chipRing: 'ring-rose-400/30',
    chipText: 'text-rose-200',
    borderAccent: 'before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-rose-400/70'
  },
  pending: {
    label: 'PENDING',
    icon: Icon.dot,
    tileBg: 'bg-slate-800/60',
    tileRing: 'ring-slate-700/60',
    tileText: 'text-slate-500',
    chipBg: 'bg-slate-800/40',
    chipRing: 'ring-slate-700/40',
    chipText: 'text-slate-500',
    borderAccent: ''
  },
  disabled: {
    label: 'DISABLED',
    icon: Icon.dot,
    tileBg: 'bg-slate-800/30',
    tileRing: 'ring-slate-800/60',
    tileText: 'text-slate-600',
    chipBg: 'bg-slate-800/30',
    chipRing: 'ring-slate-800/40',
    chipText: 'text-slate-600',
    borderAccent: ''
  }
};

export const resolveStatusKey = (source) => {
  if (source.enabled === false) return 'disabled';
  if (source.status === 'complete') return 'complete';
  if (source.status === 'refreshing') return 'refreshing';
  if (source.status === 'failed' || source.status === 'error') return 'failed';
  return 'pending';
};
