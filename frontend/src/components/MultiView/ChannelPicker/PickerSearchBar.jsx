import React from 'react';
import { TabButton } from './PickerStates';

/** The search box, the Results / Favorites tabs, and Find working. */
export default function PickerSearchBar({
  inputRef, filter, setFilter, onSearch, submitSearch, hasFilterDivergence, currentQuery,
  isFavoritesTab, setActiveTab, tabLoading, tabShown, tabTotal, candidates, loading, favorites, favoritesLoading,
  onTestChannel, filteredCandidates, autoFinding, autoFindProgress, stopAutoFind, runAutoFind
}) {
  return (
    <>
      {/* ── SEARCH + FILTER BAR ──────────────────────────────────
          One input, two roles. Typing narrows the visible rows
          client-side; pressing Enter (or clicking the ↵ button)
          re-queries the backend with the input value. The little
          "↵ to search" chip lights up when the input has diverged
          from the active backend query, so the user can see
          they're about to commit a new search. */}
      <div className="flex-shrink-0 px-4 pt-3 pb-2.5 border-b border-slate-800/60 space-y-2">
        <div className={`relative group/filter rounded-xl border transition ${
          hasFilterDivergence
            ? 'border-amber-500/50 bg-slate-900 shadow-[0_0_0_3px_rgba(251,191,36,0.08)]'
            : filter
              ? 'border-cyan-500/40 bg-slate-900 shadow-[0_0_0_3px_rgba(34,211,238,0.07)]'
              : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
        }`}>
          <svg className={`absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 transition ${
            hasFilterDivergence
              ? 'text-amber-300'
              : filter
                ? 'text-cyan-300'
                : 'text-slate-500 group-hover/filter:text-slate-400'
          }`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onSearch) {
                e.preventDefault();
                submitSearch();
              }
            }}
            placeholder={
              onSearch
                ? (isFavoritesTab
                    ? 'Filter favorites · ⏎ to search all channels'
                    : 'Type to filter · ⏎ to search the backend')
                : (isFavoritesTab
                    ? 'Filter favorites by name, host, or account…'
                    : 'Filter by name, host, account, MAC, or category…')
            }
            className="w-full bg-transparent pl-10 pr-32 py-2.5 text-sm text-slate-200 placeholder-slate-500 focus:outline-none"
          />
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
            {filter && (
              <button
                type="button"
                onClick={() => {
                  setFilter('');
                  inputRef.current?.focus();
                }}
                className="p-1 rounded text-slate-500 hover:text-slate-200 transition"
                title="Clear input"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
            <span className="font-mono text-[10px] text-slate-500 tabular-nums px-1">
              {tabLoading ? '—' : (filter ? `${tabShown}/${tabTotal}` : tabTotal)}
            </span>
            {onSearch && (
              <button
                type="button"
                onClick={submitSearch}
                disabled={!hasFilterDivergence && (!filter || filter.trim().length < 2)}
                title="Search the backend (Enter)"
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border font-mono text-[10px] uppercase tracking-[0.14em] transition ${
                  hasFilterDivergence
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15 shadow-[0_0_8px_-2px_rgba(251,191,36,0.5)] mv-anim-led-breath'
                    : filter && filter.trim().length >= 2
                      ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/15'
                      : 'border-slate-800 bg-slate-900/40 text-slate-600 cursor-not-allowed'
                }`}
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                </svg>
                Search
              </button>
            )}
          </div>
        </div>

        {/* Tab strip + active-query chip. The chip shows what the
            CURRENT backend results are for; when the input has
            diverged from it, the chip dims and the Search button
            lights up to invite a re-query. */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900/60 p-0.5">
            <TabButton
              active={!isFavoritesTab}
              onClick={() => setActiveTab('results')}
              label="Results"
              count={candidates.length}
              loading={loading}
              accentColor="cyan"
            />
            <TabButton
              active={isFavoritesTab}
              onClick={() => setActiveTab('favorites')}
              label="Favorites"
              count={favorites.length}
              loading={favoritesLoading}
              accentColor="amber"
              icon={
                <svg viewBox="0 0 24 24" className="w-3 h-3" fill="currentColor">
                  <path d="M12 21s-7.5-4.7-9.6-9.4C1.1 8.4 3.4 5 7 5c2 0 3.8 1.1 5 2.7C13.2 6.1 15 5 17 5c3.6 0 5.9 3.4 4.6 6.6C19.5 16.3 12 21 12 21z" />
                </svg>
              }
            />
          </div>

          {/* Auto-find — probes down the list until something plays, so the
              user is not hand-testing 200 lookalike accounts. */}
          {onTestChannel && !isFavoritesTab && filteredCandidates.length > 1 && (
            autoFinding ? (
              <button
                type="button"
                onClick={stopAutoFind}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-cyan-500/40 bg-cyan-500/[0.10] font-mono text-[10px] uppercase tracking-[0.14em] text-cyan-200 hover:bg-cyan-500/20 transition"
                title="Stop searching"
              >
                <span className="w-1.5 h-1.5 rounded-sm bg-cyan-300" />
                Stop
                {autoFindProgress && !autoFindProgress.done && (
                  <span className="tabular-nums text-cyan-300/70">
                    {autoFindProgress.index}/{autoFindProgress.total}
                  </span>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => runAutoFind(filteredCandidates)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-800 bg-slate-900/40 font-mono text-[10px] uppercase tracking-[0.14em] text-slate-400 hover:text-cyan-200 hover:border-cyan-500/40 hover:bg-cyan-500/[0.06] transition"
                title="Test each entry in order and stop at the first one that plays"
              >
                <svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12a7 7 0 0114 0" />
                  <path d="M8.5 12a3.5 3.5 0 017 0" />
                  <circle cx="12" cy="18" r="1.4" fill="currentColor" stroke="none" />
                </svg>
                Find working
              </button>
            )
          )}

          {autoFindProgress?.done && (
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md font-mono text-[10px] ring-1 ${
                autoFindProgress.name
                  ? 'text-emerald-300 bg-emerald-500/[0.08] ring-emerald-500/30'
                  : 'text-amber-300 bg-amber-500/[0.08] ring-amber-500/30'
              }`}
            >
              {autoFindProgress.name
                ? `Found ${autoFindProgress.name}`
                : 'Nothing played — try another search'}
            </span>
          )}

          {currentQuery && !isFavoritesTab && (
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border font-mono text-[10px] tracking-tight transition ${
                hasFilterDivergence
                  ? 'border-slate-800 bg-slate-900/40 text-slate-600'
                  : 'border-cyan-500/25 bg-cyan-500/[0.06] text-cyan-200/90'
              }`}
              title={`Current backend results are for "${currentQuery}"`}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-2.5 h-2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <span className="truncate max-w-[160px]">"{currentQuery}"</span>
            </span>
          )}
        </div>
      </div>
    </>
  );
}
