import React from 'react';
import { CopyIcon } from '../copy';
import { scoreTone } from '../signals';
import { DETAILS, GRADE_WORD } from './grades';

/** One stroke set, so each reading has a fixed picture to look for. */
const PATHS = {
  streams: <><rect x="3" y="4" width="8" height="7" rx="1.5" /><rect x="13" y="4" width="8" height="7" rx="1.5" /><rect x="3" y="13" width="8" height="7" rx="1.5" /><rect x="13" y="13" width="8" height="7" rx="1.5" /></>,
  start: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9 2h6" /></>,
  left: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  played: <><circle cx="12" cy="12" r="9" /><path d="M10 8.5v7l6-3.5z" fill="currentColor" /></>,
  picture: <><rect x="2" y="5" width="20" height="13" rx="2" /><path d="M8 21h8" /></>,
  usa: <path d="M5 21V4M5 4h12l-2 4 2 4H5" />,
  where: <><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
};

export function Icon({ name, className = 'h-[18px] w-[18px]' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

/** The shape half of the grade code, so it reads without colour too. */
export function Mark({ grade, className = 'h-3.5 w-3.5' }) {
  const p = {
    best: <path d="M8 1.5l2 4.3 4.6.5-3.4 3.1 1 4.6L8 11.6 3.8 14l1-4.6L1.4 6.3 6 5.8z" fill="currentColor" />,
    good: <path d="M3 8.5l3.2 3L13 4.5" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />,
    ok: <path d="M3.5 8h9" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />,
    weak: <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />,
    unk: <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeDasharray="2.5 2" />,
  }[grade];
  return <svg viewBox="0 0 16 16" className={`shrink-0 ${className}`} aria-hidden="true">{p}</svg>;
}

/** Text colour per grade (static class names, so Tailwind keeps them). */
export const TEXT = { best: 'text-purple-300', good: 'text-emerald-300', ok: 'text-amber-300', weak: 'text-red-300', unk: 'text-slate-500' };
/** Soft tint per grade, for tiles and pills. */
export const TINT = {
  best: 'bg-purple-400/20 ring-1 ring-inset ring-purple-400',
  good: 'bg-emerald-400/15',
  ok: 'bg-amber-400/15',
  weak: 'bg-red-400/20 ring-1 ring-inset ring-red-400',
  unk: 'border border-dashed border-slate-600',
};
/** Solid fill per grade, for cells and blocks that must read from across the room. */
export const SOLID = {
  best: 'bg-purple-400 text-purple-950',
  good: 'bg-emerald-800 text-emerald-50',
  ok: 'bg-amber-800 text-amber-50',
  weak: 'bg-red-700 text-white',
  unk: 'text-slate-400 ring-2 ring-inset ring-slate-600',
};

/** "5 streams at once: best in list", for aria-labels and hover. */
export const say = (k, a, grade) => {
  const d = DETAILS[k];
  const text = d.text(a.readings || {});
  return `${text === '?' ? `${d.name}: not reported` : `${text}${d.long ? ` ${d.long}` : ''}`} (${GRADE_WORD[grade]})`;
};

/**
 * Rank, server and login (goes to the account), View, Copy, and the score:
 * the same in every theme so the actions never move.
 */
export function AccountHead({ a, i, ctx, size = 'md' }) {
  const { onJump, onView, onCopyOne, copied } = ctx;
  const big = size === 'lg';
  return (
    <div className="flex items-center gap-3">
      <span className="w-5 shrink-0 font-mono text-[13px] font-bold tabular-nums text-slate-500">{i + 1}</span>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onJump(a.id); }}
        title="Go to this account"
        className="min-w-0 flex-1 rounded text-left leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
      >
        <b className={`block truncate font-bold text-slate-50 ${big ? 'text-[18px]' : 'text-[16px]'}`}>{a.host}</b>
        <span className="block truncate font-mono text-[13px] text-slate-400">{a.login || '—'}</span>
      </button>
      {onView && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onView(a.id); }}
          aria-label={`View channels of ${a.login || a.host}`}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-[13px] font-bold text-cyan-300 hover:bg-cyan-400/10 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
        >View<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3 w-3" aria-hidden="true"><path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
      )}
      {onCopyOne && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onCopyOne(a, i); }}
          aria-label={`Copy login for ${a.login || a.host}`}
          title={copied === a.id ? 'Copied to clipboard' : 'Copy login info'}
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 ${copied === a.id ? 'bg-emerald-500/10 text-emerald-300' : 'text-slate-500 hover:bg-slate-800 hover:text-slate-200'}`}
        >
          <CopyIcon done={copied === a.id} />
        </button>
      )}
      <Score value={a.score} />
    </div>
  );
}

export function Score({ value, className = 'text-[24px]' }) {
  return (
    <span className={`shrink-0 font-mono font-extrabold tabular-nums tracking-tight ${scoreTone(value)} ${className}`}>
      {value}<small className="ml-0.5 text-[10px] font-semibold tracking-wider text-slate-500">/100</small>
    </span>
  );
}

/** A row every theme wraps an account in: clicking anywhere goes to the account. */
export function Row({ a, ctx, className = '', children }) {
  return (
    <div
      onClick={() => ctx.onJump(a.id)}
      className={`cursor-pointer border-b border-slate-800 transition-colors hover:bg-cyan-400/[0.04] focus-within:bg-cyan-400/[0.04] ${className}`}
    >
      {children}
    </div>
  );
}
