import React, { useRef } from 'react';

/**
 * Health-bucket filter for the sources list.
 *
 * Reuses the segmented-shell vocabulary of the header's refresh bank so the
 * page reads as one control system, but in neutral slate rather than emerald:
 * this selects WHAT YOU SEE, the emerald bank selects WHAT GETS REFRESHED, and
 * only one of them should be the loud thing in the header.
 *
 * The counts are the content. "Failing 65" is the fact the user came for, so it
 * is set in tabular numerals at the same weight as the label rather than tucked
 * into a pill.
 */

// Buckets partition the list — every source lands in exactly one, so nothing
// can hide. `failing` deliberately absorbs the leftovers (warn that isn't a
// throttle, unknown) rather than leaving them visible only under All.
const TABS = [
  { key: 'all',       label: 'All',       hue: 'slate'   },
  { key: 'working',   label: 'Working',   hue: 'emerald' },
  { key: 'failing',   label: 'Failing',   hue: 'red'     },
  { key: 'expired',   label: 'Expired',   hue: 'violet'  },
  { key: 'throttled', label: 'Throttled', hue: 'amber'   },
];

const HUE = {
  slate: {
    active: 'bg-slate-500/[0.18] text-slate-50',
    idle:   'text-slate-400 hover:bg-slate-500/[0.10] hover:text-slate-100',
    dot:    'bg-slate-400',
    dotOn:  'bg-slate-300 shadow-[0_0_6px_rgba(148,163,184,0.7)]',
    rule:   'bg-slate-300/60',
  },
  emerald: {
    active: 'bg-emerald-500/[0.18] text-emerald-50',
    idle:   'text-slate-400 hover:bg-emerald-500/[0.10] hover:text-emerald-100',
    dot:    'bg-emerald-500/50',
    dotOn:  'bg-emerald-400 shadow-[0_0_6px_rgba(16,185,129,0.8)]',
    rule:   'bg-emerald-300/60',
  },
  red: {
    active: 'bg-red-500/[0.18] text-red-50',
    idle:   'text-slate-400 hover:bg-red-500/[0.10] hover:text-red-100',
    dot:    'bg-red-500/50',
    dotOn:  'bg-red-400 shadow-[0_0_6px_rgba(248,113,113,0.8)]',
    rule:   'bg-red-300/60',
  },
  violet: {
    active: 'bg-violet-500/[0.18] text-violet-50',
    idle:   'text-slate-400 hover:bg-violet-500/[0.10] hover:text-violet-100',
    dot:    'bg-violet-500/50',
    dotOn:  'bg-violet-400 shadow-[0_0_6px_rgba(167,139,250,0.8)]',
    rule:   'bg-violet-300/60',
  },
  amber: {
    active: 'bg-amber-500/[0.18] text-amber-50',
    idle:   'text-slate-400 hover:bg-amber-500/[0.10] hover:text-amber-100',
    dot:    'bg-amber-500/50',
    dotOn:  'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]',
    rule:   'bg-amber-300/60',
  },
};

const SourceFilterTabs = ({ value, onChange, counts, disabled = false }) => {
  const refs = useRef({});

  // Roving focus: tablists are expected to move selection with the arrow keys,
  // and this one is the page's primary navigation once a refresh has finished.
  const onKeyDown = (e) => {
    const i = TABS.findIndex((t) => t.key === value);
    let next = null;
    if (e.key === 'ArrowRight') next = TABS[(i + 1) % TABS.length];
    else if (e.key === 'ArrowLeft') next = TABS[(i - 1 + TABS.length) % TABS.length];
    else if (e.key === 'Home') next = TABS[0];
    else if (e.key === 'End') next = TABS[TABS.length - 1];
    if (!next) return;
    e.preventDefault();
    onChange(next.key);
    refs.current[next.key]?.focus();
  };

  // Five tabs exceed a phone's width, so the strip scrolls. Without this the
  // selected tab can sit off-screen after a tap or an arrow-key move.
  React.useEffect(() => {
    refs.current[value]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value]);

  return (
    <div
      role="tablist"
      aria-label="Filter sources by status"
      onKeyDown={onKeyDown}
      className={[
        'inline-flex items-stretch rounded-xl overflow-hidden',
        'border border-slate-700/70 bg-slate-950/40',
        disabled ? 'opacity-40 pointer-events-none' : '',
      ].filter(Boolean).join(' ')}
    >
      {TABS.map((tab, idx) => {
        const on = value === tab.key;
        const hue = HUE[tab.hue];
        const count = counts?.[tab.key] ?? 0;
        // An empty bucket still shows: "Failing 0" is the result the user is
        // working toward, so it earns its place on screen.
        const empty = count === 0 && tab.key !== 'all';

        return (
          <button
            key={tab.key}
            ref={(el) => { refs.current[tab.key] = el; }}
            role="tab"
            type="button"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(tab.key)}
            className={[
              'group/tab relative inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-2.5',
              'transition-[background-color,color] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-300/70',
              idx > 0 ? 'border-l border-slate-700/60' : '',
              on ? hue.active : hue.idle,
              !on && empty ? 'opacity-55' : '',
            ].filter(Boolean).join(' ')}
          >
            <span
              aria-hidden
              className={[
                // Hidden on phones: four tabs plus dots overflow a 390px
                // screen, and the dot only restates what the label and the
                // active tint already say. Fitting Throttled on screen matters
                // more than the reinforcement.
                'hidden sm:block h-1.5 w-1.5 rounded-full transition-all duration-150',
                on ? hue.dotOn : hue.dot,
              ].join(' ')}
            />
            <span className="font-mono font-semibold uppercase leading-none text-[10px] tracking-[0.08em] sm:tracking-[0.16em]">
              {tab.label}
            </span>
            <span
              className={[
                'font-mono tabular-nums leading-none text-[11px] font-semibold',
                on ? '' : 'text-slate-500',
              ].join(' ')}
            >
              {count}
            </span>

            {/* Selected rule — the same hairline tell the refresh bank uses on
                hover, promoted here to carry the persistent selected state. */}
            <span
              aria-hidden
              className={[
                'pointer-events-none absolute inset-x-2.5 bottom-[3px] h-px transition-colors duration-150',
                on ? hue.rule : 'bg-transparent group-hover/tab:bg-slate-400/40',
              ].join(' ')}
            />
          </button>
        );
      })}
    </div>
  );
};

export default SourceFilterTabs;
