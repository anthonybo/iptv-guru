import React, { useEffect, useRef, useState } from 'react';
import { NAV_ITEMS } from '../../Sidebar';

/**
 * Phone navigation (2026-11-28). Below md the desktop rail took 56 of 390 px on every
 * page, so phones get a bottom tab bar instead: the four places you go to watch, within
 * thumb reach, and More for everything else (a sheet listing every page with its count).
 * Hidden from md up, where the rail returns. Respects the home-indicator safe area.
 */
const PRIMARY = ['movies', 'series', 'guide', 'liveevents'];
const SHORT = { movies: 'Movies', series: 'TV', guide: 'Guide', liveevents: 'Live' };

const fmt = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export default function MobileNav({ activeTab, setActiveTab, counts = {} }) {
  const [open, setOpen] = useState(false);
  const sheetRef = useRef(null);
  const items = Object.fromEntries(NAV_ITEMS.map((i) => [i.id, i]));
  const moreActive = !PRIMARY.includes(activeTab);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    sheetRef.current?.querySelector('button')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const go = (id) => { setOpen(false); setActiveTab(id); };

  return (
    <>
      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-800/80 bg-slate-950/95 backdrop-blur-md md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <ul className="grid h-14 grid-cols-5">
          {PRIMARY.map((id) => (
            <li key={id}>
              <Tab icon={items[id].icon} label={SHORT[id]} active={activeTab === id} onClick={() => go(id)} />
            </li>
          ))}
          <li>
            <Tab
              icon={<IconMore />}
              label="More"
              active={moreActive || open}
              onClick={() => setOpen((o) => !o)}
              expanded={open}
            />
          </li>
        </ul>
      </nav>

      {open && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="All pages">
          <button type="button" aria-label="Close" className="absolute inset-0 h-full w-full cursor-default bg-black/60" onClick={() => setOpen(false)} />
          <div
            ref={sheetRef}
            className="absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-slate-800 bg-slate-900 px-3 pt-2 shadow-[0_-12px_40px_rgba(0,0,0,0.5)] motion-safe:animate-[sheetup_.22s_cubic-bezier(.16,1,.3,1)]"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.75rem)' }}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-700" aria-hidden />
            <ul className="grid grid-cols-2 gap-1.5">
              {NAV_ITEMS.map((item) => {
                const n = item.countKey ? counts[item.countKey] : undefined;
                const active = activeTab === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => go(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`flex min-h-[52px] w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors ${active ? 'bg-cyan-500/15 text-cyan-100 ring-1 ring-cyan-500/30' : 'bg-slate-800/50 text-slate-200 active:bg-slate-800'}`}
                    >
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center [&>svg]:h-5 [&>svg]:w-5 ${active ? 'text-cyan-300' : 'text-slate-400'}`}>{item.icon}</span>
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {n > 0 && <span className="shrink-0 font-mono text-[12px] tabular-nums text-slate-500">{fmt(n)}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

function Tab({ icon, label, active, onClick, expanded }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active && expanded === undefined ? 'page' : undefined}
      aria-expanded={expanded}
      className={`flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${active ? 'text-cyan-300' : 'text-slate-400 active:text-slate-200'}`}
    >
      <span className="flex h-6 w-6 items-center justify-center [&>svg]:h-[22px] [&>svg]:w-[22px]">{icon}</span>
      {label}
    </button>
  );
}

function IconMore() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </svg>
  );
}
