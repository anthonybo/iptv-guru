import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * Notifications as a quiet activity log (chosen from the toast mocks,
 * 2026-11-24). Toasts used to stack top-centre, 480 px wide, over the top
 * Multi-View tiles' title strips; 116 call sites send them, most routine.
 *
 *  - Every message goes to the Activity log behind the bell in the sidebar
 *    (ActivityBell), kept for this browser session. A repeat folds into ×N.
 *  - Only failures and warnings pop: one line, bottom-left, one at a time,
 *    pausing on hover, taking no clicks except its own link and close.
 *  - Successes and info never pop, even with an action: the bell pulses and
 *    its count says they arrived; their action waits in the log.
 *
 * API unchanged for every caller:
 *   showToast(message, type = 'success', duration = 3000, action = null)
 *     type:   'success' | 'error' | 'warning' | 'info'
 *     action: { label, onClick } — optional
 */

const LOG_KEY = 'activity-log:v1';
const MAX_ENTRIES = 200;
const FOLD_MS = 60 * 1000; // the same message again within a minute is a repeat
const POP_MS = { error: 6000, warning: 5000 };

const TONE = {
  error: { dot: 'bg-rose-400', ring: 'ring-rose-400/35', label: 'Failed' },
  warning: { dot: 'bg-amber-400', ring: 'ring-amber-400/35', label: 'Warning' },
  success: { dot: 'bg-emerald-400', ring: 'ring-emerald-400/30', label: 'Done' },
  info: { dot: 'bg-cyan-400', ring: 'ring-cyan-400/30', label: 'Info' },
};
// Only failures and warnings pop, with their action if they have one. A success
// never pops, even with an action (2026-11-24, variant E): it waits in the log
// and the bell pulses.
const pops = (e) => e.type === 'error' || e.type === 'warning';

/* ── Store ─────────────────────────────────────────────────────────────── */

const hydrate = () => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(LOG_KEY) || 'null');
    if (saved && Array.isArray(saved.entries)) return { entries: saved.entries, unread: saved.unread || 0, unreadErrors: saved.unreadErrors || 0 };
  } catch { /* storage blocked or corrupt: start empty */ }
  return { entries: [], unread: 0, unreadErrors: 0 };
};

// anchor: px from the left where the sidebar ends (the bell reports it); the pop sits beside it.
let state = { ...hydrate(), pop: null, anchor: 16, pulse: 0 };
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const persist = () => {
  try {
    // Actions are functions: they live for this page only.
    const entries = state.entries.map(({ action, ...e }) => e);
    sessionStorage.setItem(LOG_KEY, JSON.stringify({ entries, unread: state.unread, unreadErrors: state.unreadErrors }));
  } catch { /* storage full or blocked: the log still works for this page */ }
};
const set = (next) => { state = { ...state, ...next }; persist(); emit(); };

export const activity = {
  subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
  get: () => state,
  add({ message, type = 'success', duration = 3000, action = null }) {
    const text = String(message ?? '');
    const kind = TONE[type] ? type : 'info';
    const now = Date.now();
    const [last, ...rest] = state.entries;
    let entry;
    let entries;
    if (last && last.message === text && last.type === kind && now - last.at < FOLD_MS) {
      entry = { ...last, count: (last.count || 1) + 1, at: now, action: action || last.action };
      entries = [entry, ...rest];
    } else {
      entry = { id: `${now}-${Math.random().toString(36).slice(2, 7)}`, message: text, type: kind, at: now, count: 1, action };
      entries = [entry, ...state.entries].slice(0, MAX_ENTRIES);
    }
    const pop = pops(entry) ? { id: entry.id, ms: Math.max(duration || 0, action ? 10000 : POP_MS[kind] || 4000), shownAt: now } : state.pop;
    set({
      entries,
      pop,
      pulse: pops(entry) ? state.pulse : state.pulse + 1,
      unread: state.unread + 1,
      unreadErrors: state.unreadErrors + (kind === 'error' ? 1 : 0),
    });
  },
  dismissPop() { if (state.pop) set({ pop: null }); },
  setAnchor(px) { if (px !== state.anchor) { state = { ...state, anchor: px }; emit(); } },
  markRead() { if (state.unread || state.unreadErrors) set({ unread: 0, unreadErrors: 0 }); },
  clear() { set({ entries: [], pop: null, unread: 0, unreadErrors: 0 }); },
};

// Anything still dispatching the old window event lands in the log too.
if (typeof window !== 'undefined') {
  window.addEventListener('showToast', (e) => activity.add(e.detail || {}));
}

const useActivity = () => useSyncExternalStore(activity.subscribe, activity.get, activity.get);

/** Helper used across the app. Signature preserved. */
export const showToast = (message, type = 'success', duration = 3000, action = null) => {
  activity.add({ message, type, duration, action });
};

const clock = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/* ── Pop: the one message that may need you ─────────────────────────── */

export const ToastContainer = () => {
  const { entries, pop, anchor } = useActivity();
  const entry = pop && entries.find((e) => e.id === pop.id);
  const [hover, setHover] = useState(false);
  const left = useRef(0);

  // Count down only while not hovered; a repeat (new shownAt) starts over.
  useEffect(() => { left.current = pop ? pop.ms : 0; }, [pop?.id, pop?.shownAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pop || hover) return undefined;
    const started = Date.now();
    const t = setTimeout(() => activity.dismissPop(), left.current);
    return () => { clearTimeout(t); left.current -= Date.now() - started; };
  }, [pop?.id, pop?.shownAt, hover]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!entry) return null;
  const tone = TONE[entry.type];
  return (
    <div className="fixed bottom-4 z-[10000] pointer-events-none" style={{ left: anchor + 12 }} aria-live="assertive">
      <div
        role="alert"
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        className={`pointer-events-auto flex items-center gap-2.5 min-h-[38px] max-w-[min(560px,calc(100vw-32px))] rounded-[9px] bg-slate-900 pl-3 pr-1.5 py-1.5 ring-1 ${tone.ring} shadow-[0_10px_28px_-8px_rgba(0,0,0,0.7)] animate-[popIn_180ms_cubic-bezier(.2,.8,.2,1)]`}
      >
        <span className={`w-[7px] h-[7px] rounded-full flex-none ${tone.dot}`} aria-hidden />
        <p className="min-w-0 text-[13px] leading-snug text-slate-100 line-clamp-2 break-words" title={entry.message}>
          <span className="sr-only">{tone.label}: </span>{entry.message}
        </p>
        {entry.count > 1 && <span className="flex-none font-mono text-[10.5px] font-bold tabular-nums text-slate-400">×{entry.count}</span>}
        {entry.action && (
          <button
            type="button"
            onClick={() => { entry.action.onClick?.(); activity.dismissPop(); }}
            className="flex-none whitespace-nowrap px-1 text-[12.5px] font-semibold text-cyan-300 hover:text-cyan-200 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 rounded"
          >
            {entry.action.label}
          </button>
        )}
        <button
          type="button"
          onClick={() => activity.dismissPop()}
          aria-label="Dismiss"
          className="flex-none w-[22px] h-[22px] grid place-items-center rounded-[5px] text-slate-400 hover:text-slate-100 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50"
        >
          <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M6 18L18 6" /></svg>
        </button>
      </div>
    </div>
  );
};

/* ── Bell + Activity log (lives in the sidebar's bottom cap) ────────── */

const BellIcon = () => (
  <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" />
  </svg>
);

export function ActivityBell({ variant = 'compact' }) {
  const { entries, unread, unreadErrors, anchor, pulse } = useActivity();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  // Tell the pop where the sidebar ends, so it sits beside it whatever its width.
  useEffect(() => {
    const aside = ref.current?.closest('aside');
    if (!aside) return undefined;
    const measure = () => activity.setAnchor(Math.round(aside.getBoundingClientRect().right));
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(aside);
    return () => { ro?.disconnect(); activity.setAnchor(16); };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    activity.dismissPop();
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  // Read while open, including messages that arrive meanwhile.
  useEffect(() => { if (open) activity.markRead(); }, [open, entries.length]);

  const badge = unread > 0 && (
    <span className={`absolute -top-1 -right-1.5 min-w-[16px] h-4 px-1 rounded-full font-mono text-[9.5px] font-bold leading-4 text-center tabular-nums ${unreadErrors ? 'bg-rose-400 text-rose-950' : 'bg-slate-600 text-white'}`}>
      {unread > 99 ? '99+' : unread}
    </span>
  );

  return (
    <div ref={ref} className={variant === 'row' ? 'relative' : 'relative self-center'}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`Activity${unread ? `, ${unread} new` : ''}`}
        title="Activity"
        className={`relative flex items-center gap-2 rounded-md text-slate-400 hover:text-cyan-200 hover:bg-cyan-500/10 transition focus:outline-none focus:ring-1 focus:ring-cyan-500/40 ${
          variant === 'row' ? 'w-full px-2 py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em]' : 'h-9 w-9 justify-center'
        } ${open ? 'text-cyan-200 bg-cyan-500/10' : ''}`}
      >
        <span className="relative"><BellIcon />{badge}</span>
        {/* Two rings when news arrives that didn't pop (keyed, so each new one replays it). */}
        {pulse > 0 && !open && (
          <span key={pulse} aria-hidden className="pointer-events-none absolute inset-[-3px] rounded-[10px] ring-1 ring-cyan-400/60 opacity-0 animate-[bellRing_1.6s_ease-out_2] motion-reduce:hidden" />
        )}
        {variant === 'row' && <span>Activity</span>}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Activity"
          style={{ left: anchor + 8 }}
          className="fixed bottom-3 z-[10001] w-[380px] max-h-[65vh] flex flex-col rounded-xl bg-slate-900 ring-1 ring-slate-700/80 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.8)]"
        >
          <div className="flex items-center gap-2 px-4 pt-3.5 pb-2.5 border-b border-slate-800">
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-slate-300">Activity</span>
            <span className="text-[11.5px] text-slate-400">this session</span>
            <span className="flex-1" />
            {entries.length > 0 && (
              <button type="button" onClick={() => activity.clear()} className="h-6 px-2 rounded font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 hover:text-slate-100">Clear</button>
            )}
          </div>
          {entries.length === 0 ? (
            <p className="px-4 py-8 text-center text-[12.5px] text-slate-400">Nothing yet. Messages from the app collect here.</p>
          ) : (
            <ol className="overflow-auto py-1.5">
              {entries.map((e) => (
                <li key={e.id} className="grid grid-cols-[8px_1fr_auto] gap-x-2.5 items-baseline px-4 py-2 hover:bg-slate-800/50">
                  <span className={`w-2 h-2 rounded-full translate-y-[1px] ${TONE[e.type].dot}`} aria-hidden />
                  <span className="text-[12.5px] leading-snug text-slate-200 whitespace-pre-line break-words">
                    <span className="sr-only">{TONE[e.type].label}: </span>{e.message}
                    {e.count > 1 && <span className="ml-1.5 font-mono text-[10.5px] font-bold text-slate-400">×{e.count}</span>}
                    {e.action && (
                      <button type="button" onClick={() => e.action.onClick?.()} className="ml-2 text-[12px] font-semibold text-cyan-300 underline underline-offset-2 hover:text-cyan-200">{e.action.label}</button>
                    )}
                  </span>
                  <time className="font-mono text-[10.5px] tabular-nums text-slate-400" dateTime={new Date(e.at).toISOString()}>{clock(e.at)}</time>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
