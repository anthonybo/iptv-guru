import React from 'react';

// ── Refresh control bank ────────────────────────────────
// Four scopes stitched into one emerald shell — ALL is the
// primary action (heavier weight + slightly brighter fill),
// the three sub-scopes (Channels / Movies / Series) sit
// shoulder-to-shoulder so the user reads what each one
// actually does without opening a menu. The active cell
// swaps its label for the live "32/75" progress count;
// the other three lock to communicate "only one scope at
// a time." Cancel appears as a sibling chip so the bank's
// internal structure stays consistent in both states.
//
// No layout shift on activation — each cell carries a
// min-width sized for its longest legible state.
const RefreshBank = ({
  visibleSources,
  throttleHeld,
  refreshingMode,
  isRefreshingAll,
  refreshProgress,
  handleRefreshAll,
  setHoveredMode,
  cancelRefresh,
}) => {
  // The bank refreshes whatever the active tab is showing, so the
  // tab doubles as the refresh scope. On Throttled it is held shut
  // while the cooldown runs: firing again there is the one action
  // that makes the user's problem worse.
  const allDisabled = visibleSources.length === 0 || throttleHeld;
  const REFRESH_MODES = [
    {
      key: 'all',
      // "Everything" not "ALL": the bucket tabs directly below have
      // their own "All", and the two meant different nouns — all
      // DATA TYPES here vs all SOURCES there — while sitting 40px
      // apart. Same word, different scope, is the whole reason this
      // control read as a second row of tabs.
      label: 'Refresh everything',
      title: 'Channels + Movies + TV Series. Slowest (~5 min/source).',
      primary: true,
      minW: 'min-w-[72px]',
      renderIcon: (cls) => (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
        </svg>
      )
    },
    {
      key: 'channels',
      label: 'Channels',
      title: 'Live channel listings only. Fast (~20s/source).',
      minW: 'min-w-[112px]',
      renderIcon: (cls) => (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.55a11 11 0 0 1 14.08 0" />
          <path d="M1.42 9a16 16 0 0 1 21.16 0" />
          <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
          <circle cx="12" cy="20" r="1" fill="currentColor" stroke="none" />
        </svg>
      )
    },
    {
      key: 'movies',
      label: 'Movies',
      title: 'VOD movies catalog only. ~2 min/source.',
      minW: 'min-w-[98px]',
      renderIcon: (cls) => (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M10 9.5l5 2.5-5 2.5z" fill="currentColor" stroke="none" />
        </svg>
      )
    },
    {
      key: 'series',
      label: 'TV Series',
      title: 'VOD series catalog only. ~2 min/source.',
      minW: 'min-w-[102px]',
      renderIcon: (cls) => (
        <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="8" width="13" height="11" rx="1.5" />
          <path d="M7 8V5h14v11h-3" />
        </svg>
      )
    }
  ];

  return (
    <>
      <div
        role="group"
        aria-label="Refresh"
        className={[
          // Phones: the four cells scroll sideways inside the bank instead of pushing the page wider.
          'inline-flex max-w-full items-stretch rounded-xl overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
          'border border-emerald-500/40 bg-slate-950/30',
          'shadow-lg shadow-emerald-900/20',
          allDisabled ? 'opacity-40 pointer-events-none' : ''
        ].filter(Boolean).join(' ')}
      >
        {REFRESH_MODES.map((mode, idx) => {
          const isActive = refreshingMode === mode.key;
          const isLocked = isRefreshingAll && !isActive;
          return (
            <button
              key={mode.key}
              type="button"
              onClick={() =>
                handleRefreshAll(visibleSources, null, mode.key)
              }
              disabled={isLocked}
              onMouseEnter={() => setHoveredMode(mode.key)}
              onMouseLeave={() => setHoveredMode(null)}
              onFocus={() => setHoveredMode(mode.key)}
              onBlur={() => setHoveredMode(null)}
              title={isActive
                ? `Refreshing ${refreshProgress.current}/${refreshProgress.total} sources — ${mode.label}…`
                : mode.title}
              aria-label={mode.title}
              aria-pressed={isActive}
              className={[
                'group/cell relative inline-flex shrink-0 items-center gap-1.5 px-3 py-2.5',
                'transition-[background-color,color,opacity] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
                idx > 0 ? 'border-l border-emerald-500/25' : '',
                mode.minW,
                // STATE PRIORITY: active > locked > primary > default
                isActive
                  ? 'bg-emerald-500/25 text-emerald-50'
                  : isLocked
                  ? 'bg-transparent text-emerald-200/25 cursor-not-allowed'
                  : mode.primary
                  ? 'bg-emerald-500/[0.14] text-emerald-50 hover:bg-emerald-500/[0.22]'
                  : 'bg-transparent text-emerald-200/85 hover:bg-emerald-500/[0.10] hover:text-emerald-50'
              ].filter(Boolean).join(' ')}
            >
              {mode.renderIcon(`w-4 h-4 flex-shrink-0 ${isActive ? 'animate-spin' : ''}`)}
              {isActive ? (
                <span className="inline-flex items-baseline gap-1.5 leading-none">
                  <span
                    className="font-mono tabular-nums text-[11px] font-semibold text-emerald-100"
                    aria-live="polite"
                  >
                    {refreshProgress.current}/{refreshProgress.total}
                  </span>
                  <span
                    className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.16em] text-emerald-200/85"
                  >
                    {mode.label}
                  </span>
                </span>
              ) : (
                <span
                  className={[
                    'font-mono font-semibold uppercase leading-none',
                    mode.primary
                      ? 'text-[10.5px] tracking-[0.22em]'
                      : 'text-[10px] tracking-[0.16em]'
                  ].join(' ')}
                >
                  {mode.label}
                </span>
              )}
              {/* Hairline underline on hover for non-primary,
                  non-active cells — gives a "selected/about-to-fire"
                  tell without changing layout. */}
              {!isActive && !isLocked && !mode.primary && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-2 bottom-[3px] h-px bg-emerald-300/0 group-hover/cell:bg-emerald-300/50 transition-colors duration-150"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Cancel — sibling chip in rose. Only renders mid-flight.
          Slim gap (gap-1.5 in the parent flex) sets it apart
          from the emerald bank without orphaning it. */}
      {isRefreshingAll && (
        <button
          onClick={cancelRefresh}
          title="Stop the in-flight refresh"
          aria-label="Cancel refresh"
          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-500/15 hover:bg-rose-500/25 hover:border-rose-500/65 text-rose-100 px-3 py-2.5 transition-colors duration-150 shadow-lg shadow-rose-900/20"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 18L18 6M6 6l12 12" />
          </svg>
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em]">Cancel</span>
        </button>
      )}
    </>
  );
};

export default RefreshBank;
