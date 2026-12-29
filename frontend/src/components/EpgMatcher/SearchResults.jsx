import React from 'react';
import SearchResultRow from './SearchResultRow';

/**
 * The results panel: count, filter and sort, the list or why it is empty, and the dummy-guide button.
 */
const SearchResults = ({
    searching, searchResults, sortedSearchResults, resultFilter, setResultFilter, resultSortMethod,
    setResultSortMethod, epgSources, handleMatch, searchStatus, epgSearch, dummyEpgAdded,
    handleDummyEpgMatch, selectedChannel, loading
}) => {
    return (
        <div className="overflow-hidden rounded-md border border-slate-800/70 bg-slate-950/60">
            {/* Result count + inline filter/sort (only when >3 results to filter) */}
            {!searching && searchResults && searchResults.length > 0 && (
                <div className="flex h-10 items-center justify-between gap-2 border-b border-slate-800/70 bg-slate-900/30 px-3">
                    <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-500">
                            <span className="tabular-nums text-slate-100">{sortedSearchResults().length}</span>{' '}
                            {sortedSearchResults().length === 1 ? 'Match' : 'Matches'}
                        </span>
                        {resultFilter && (
                            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-600">
                                of <span className="tabular-nums text-slate-400">{searchResults.length}</span>
                            </span>
                        )}
                    </div>
                    {searchResults.length > 3 && (
                        <div className="flex items-center gap-2">
                            <input
                                type="text"
                                value={resultFilter}
                                onChange={(e) => setResultFilter(e.target.value)}
                                placeholder="Filter…"
                                className="h-6 w-32 rounded border border-slate-800/80 bg-slate-950 px-2 text-[11px] text-slate-200 placeholder:text-slate-600 transition focus:border-cyan-500/40 focus:outline-none focus:ring-1 focus:ring-cyan-500/20"
                            />
                            <select
                                value={resultSortMethod}
                                onChange={(e) => setResultSortMethod(e.target.value)}
                                className="h-6 rounded border border-slate-800/80 bg-slate-950 pl-2 pr-1 font-mono text-[10px] uppercase tracking-[0.14em] text-slate-300 focus:border-cyan-500/40 focus:outline-none"
                            >
                                <option value="match">By Match</option>
                                <option value="name">By Name</option>
                                <option value="programs">By Programs</option>
                            </select>
                        </div>
                    )}
                </div>
            )}

            {/* Scroll body — one of four states.
                Height: 60vh tracks the viewport so a wider
                screen gets more visible rows; a narrow one
                still scrolls. Scrollbar styled thin + slate
                so macOS users see it without hovering (the
                default auto-hide scrollbar made the panel
                look unscrollable). overscroll-contain stops
                wheel events from leaking to the page once
                the user is inside the result list. */}
            <div className="max-h-[60vh] min-h-[200px] overflow-y-auto overscroll-contain [scrollbar-width:thin] [scrollbar-color:rgb(51_65_85)_transparent]">
                {searching ? (
                    /* Searching state */
                    <div className="flex flex-col items-center justify-center gap-3 px-4 py-12 text-center">
                        <div className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-800/80">
                            <svg className="h-4 w-4 animate-spin text-cyan-400" viewBox="0 0 24 24" fill="none">
                                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
                                <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                            </svg>
                        </div>
                        <div className="space-y-1">
                            <div className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-cyan-200">
                                Scanning EPG sources
                            </div>
                            {epgSources && epgSources.length > 0 && (
                                <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500">
                                    across <span className="tabular-nums text-slate-300">{epgSources.length}</span> sources
                                </div>
                            )}
                        </div>
                    </div>
                ) : searchResults && searchResults.length > 0 ? (
                    sortedSearchResults().length > 0 ? (
                        <ul className="divide-y divide-slate-800/60">
                            {sortedSearchResults().map((result, index) => (
                                <SearchResultRow key={index} result={result} index={index} handleMatch={handleMatch} />
                            ))}
                        </ul>
                    ) : (
                        <div className="px-4 py-10 text-center">
                            <div className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-slate-400">
                                Filter hides every result
                            </div>
                            <div className="mt-1 text-[12px] text-slate-500">
                                Clear the filter to see all {searchResults.length} matches.
                            </div>
                        </div>
                    )
                ) : searchStatus ? (
                    /* No-results state */
                    <div className="flex flex-col items-center justify-center gap-3 px-4 py-12 text-center">
                        <div className="flex h-10 w-10 items-center justify-center rounded-md bg-slate-900/60 ring-1 ring-slate-800/80">
                            <svg className="h-4 w-4 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="11" cy="11" r="7" />
                                <line x1="21" y1="21" x2="16.65" y2="16.65" />
                                <line x1="8" y1="11" x2="14" y2="11" />
                            </svg>
                        </div>
                        <div className="space-y-1">
                            <div className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-slate-300">
                                {searchStatus.startsWith('No results') ? `No matches${epgSearch ? ` for "${epgSearch}"` : ''}` : searchStatus}
                            </div>
                            <div className="mx-auto max-w-xs text-[12px] text-slate-500">
                                Try one of the suggestions above, or attach a dummy EPG below.
                            </div>
                        </div>
                    </div>
                ) : (
                    /* Idle / empty state (no query entered yet) */
                    <div className="flex flex-col items-center justify-center gap-3 px-4 py-12 text-center">
                        <div className="flex h-10 w-10 items-center justify-center rounded-md bg-slate-900/60 ring-1 ring-slate-800/80">
                            <svg className="h-4 w-4 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <circle cx="11" cy="11" r="7" />
                                <line x1="21" y1="21" x2="16.65" y2="16.65" />
                            </svg>
                        </div>
                        <div className="space-y-1">
                            <div className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-slate-400">
                                Type a channel name to match
                            </div>
                            <div className="mx-auto max-w-xs text-[12px] text-slate-500">
                                Each EPG source is searched live. Best matches surface first — pick one to attach its program data to this channel.
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Footer strip: Dummy-EPG escape hatch (always visible) */}
            <div className="flex h-12 items-center justify-between gap-3 border-t border-slate-800/70 bg-slate-900/40 px-3">
                {dummyEpgAdded ? (
                    <>
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-emerald-300">
                            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M5 12l5 5L20 7" />
                            </svg>
                            Dummy EPG attached
                        </span>
                        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-600">
                            Check IPTV Editor to verify
                        </span>
                    </>
                ) : (
                    <>
                        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500">
                            No match? Attach a dummy EPG
                        </span>
                        <button
                            type="button"
                            onClick={handleDummyEpgMatch}
                            disabled={!selectedChannel || loading}
                            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-violet-500/40 bg-violet-500/[0.08] px-2.5 font-mono text-[10px] uppercase tracking-[0.18em] text-violet-200 transition hover:border-violet-400/70 hover:bg-violet-500/[0.16] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-violet-500/40 disabled:hover:bg-violet-500/[0.08]"
                            title={!selectedChannel ? 'Pick a channel first' : 'Attach dummy EPG (uses channel name as program info)'}
                        >
                            {loading ? (
                                <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none">
                                    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
                                    <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                                </svg>
                            ) : (
                                <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M12 5v14M5 12h14" />
                                </svg>
                            )}
                            Dummy EPG
                        </button>
                    </>
                )}
            </div>
        </div>
    );
};

export default SearchResults;
