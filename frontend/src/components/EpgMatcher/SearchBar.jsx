import React from 'react';

/**
 * Search field, suggestion chips, and "Save to Guide" once a guide is matched.
 */
const SearchBar = ({
    handleSearchSubmit, epgSearch, setEpgSearch, loading, suggestedIds, searchEpgChannels, epgData,
    handleAddToGuide, selectedChannel, addedToGuide
}) => {
    return (
        <div className="mb-4 space-y-2.5">
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
                <div className="relative flex-1">
                    <div className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-500">
                        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="11" cy="11" r="7" />
                            <line x1="21" y1="21" x2="16.65" y2="16.65" />
                        </svg>
                    </div>
                    <input
                        type="text"
                        value={epgSearch}
                        onChange={(e) => setEpgSearch(e.target.value)}
                        placeholder="Search EPG channels…"
                        className="h-9 w-full rounded-md border border-slate-800/80 bg-slate-950 pl-9 pr-3 text-[13px] text-slate-100 placeholder:text-slate-600 transition focus:border-cyan-500/50 focus:outline-none focus:ring-1 focus:ring-cyan-500/30"
                    />
                </div>
                <button
                    type="submit"
                    disabled={loading || !epgSearch.trim()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/[0.08] px-3 font-mono text-[10.5px] uppercase tracking-[0.18em] text-cyan-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/[0.14] focus:outline-none focus:ring-1 focus:ring-cyan-500/30 disabled:cursor-not-allowed disabled:border-slate-800/80 disabled:bg-slate-900/40 disabled:text-slate-500"
                >
                    {loading ? (
                        <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
                            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
                            <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                        </svg>
                    ) : (
                        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="11" cy="11" r="7" />
                            <line x1="21" y1="21" x2="16.65" y2="16.65" />
                        </svg>
                    )}
                    {loading ? 'Searching' : 'Search'}
                </button>
            </form>

            {/* Suggestion chips — hairline-bordered, mono caps */}
            {suggestedIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 font-mono text-[9.5px] uppercase tracking-[0.22em] text-slate-600">Try</span>
                    {suggestedIds.slice(0, 5).map((suggestion, index) => (
                        <button
                            key={index}
                            type="button"
                            onClick={() => {
                                setEpgSearch(suggestion.id);
                                searchEpgChannels(suggestion.id);
                            }}
                            className="inline-flex h-6 items-center rounded border border-slate-800/80 bg-slate-900/40 px-2 font-mono text-[10px] uppercase tracking-[0.16em] text-slate-400 transition hover:border-cyan-500/40 hover:bg-cyan-500/[0.06] hover:text-cyan-200"
                        >
                            {suggestion.id}
                        </button>
                    ))}
                </div>
            )}

            {/* Post-match Save-to-Guide affordance — only when a
                match has been confirmed (epgData populated).
                Restyled to the chip vocabulary; lives here
                rather than in the search form because it's a
                follow-on action, not a search control. */}
            {epgData && epgData.channel && (
                <div className="flex items-center justify-between gap-3 rounded-md border border-emerald-500/25 bg-emerald-500/[0.05] px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2 text-[12px]">
                        <svg className="h-3.5 w-3.5 flex-shrink-0 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M5 12l5 5L20 7" />
                        </svg>
                        <span className="truncate text-slate-200">Matched.</span>
                        <span className="truncate text-slate-500">Save to Guide for later.</span>
                    </div>
                    <button
                        type="button"
                        onClick={handleAddToGuide}
                        disabled={!selectedChannel || loading || addedToGuide}
                        className={`inline-flex h-7 flex-shrink-0 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[10px] uppercase tracking-[0.18em] transition disabled:cursor-not-allowed ${
                            addedToGuide
                                ? 'border-emerald-500/40 bg-emerald-500/[0.14] text-emerald-200'
                                : 'border-emerald-500/40 bg-emerald-500/[0.06] text-emerald-200 hover:border-emerald-400/70 hover:bg-emerald-500/[0.16] disabled:opacity-50'
                        }`}
                        title={addedToGuide ? "Channel saved — check IPTV Editor" : "Save this channel + EPG to your Guide"}
                    >
                        {loading ? (
                            <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none">
                                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
                                <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                            </svg>
                        ) : addedToGuide ? (
                            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M5 12l5 5L20 7" />
                            </svg>
                        ) : (
                            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 5v14M5 12h14" />
                            </svg>
                        )}
                        {addedToGuide ? 'Saved' : 'Save to Guide'}
                    </button>
                </div>
            )}
        </div>
    );
};

export default SearchBar;
