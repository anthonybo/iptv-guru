import React, { useState, useEffect } from 'react';
import StatusDisplay from './StatusDisplay';
import useEpgSources from './components/EpgMatcher/useEpgSources';
import { createEpgSearch } from './components/EpgMatcher/epgSearch';
import { createEpgDataLoader } from './components/EpgMatcher/epgData';
import { createMatchActions } from './components/EpgMatcher/matchActions';
import { getEpgIdSuggestions } from './components/EpgMatcher/suggestions';
import { sortSearchResults } from './components/EpgMatcher/sortResults';
import EpgProgramDisplay from './components/EpgMatcher/EpgProgramDisplay';
import SearchBar from './components/EpgMatcher/SearchBar';
import SearchResults from './components/EpgMatcher/SearchResults';

/**
 * Enhanced EPGMatcher component for matching channels with EPG data
 * Modern UI with improved handling of large datasets
 * 
 * @param {Object} props Component properties
 * @param {string} props.sessionId Current session ID
 * @param {Object} props.selectedChannel The currently selected channel
 * @param {Function} props.onEpgMatch Callback when EPG is matched
 * @param {Object} props.matchedChannels Current matched channels
 * @returns {JSX.Element} EPGMatcher component
 */
const EPGMatcher = ({ sessionId, selectedChannel, onEpgMatch, matchedChannels = {}, compactMode = false }) => {
    const [session, setSession] = useState(sessionId);
    const [epgSearch, setEpgSearch] = useState("");
    const [searchResults, setSearchResults] = useState([]);
    const [epgData, setEpgData] = useState(null);
    const [resultSortMethod, setResultSortMethod] = useState("match");
    const [, setSelectedEpgId] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [searching, setSearching] = useState(false);
    const [searchStatus, setSearchStatus] = useState("");
    const [, setSourceInfo] = useState(null);
    const [currentProgram, setCurrentProgram] = useState(null);
    const [status, setStatus] = useState("");
    const [statusType, setStatusType] = useState("info");
    const [resultFilter, setResultFilter] = useState("");
    const [suggestedIds, setSuggestedIds] = useState([]);
    const [dummyEpgAdded, setDummyEpgAdded] = useState(false);
    const [addedToGuide, setAddedToGuide] = useState(false);
    
    // Reset dummy EPG and add to guide state when channel changes
    useEffect(() => {
        setDummyEpgAdded(false);
        setAddedToGuide(false);
    }, [selectedChannel?.id]);

    const { epgSources, setEpgSources, ensureUnifiedSession, loadEpgData } = useEpgSources({ session, sessionId, onEpgMatch, setError, setStatus });

    const { searchEpgChannels } = createEpgSearch({
        session, setSearchStatus, setSearching, setSearchResults, ensureUnifiedSession, setSession,
        loadEpgData
    });
    const { fetchEpgData } = createEpgDataLoader({
        setLoading, setError, session, setEpgData, setEpgSources, setCurrentProgram, setSourceInfo
    });
    const { handleDummyEpgMatch, handleAddToGuide, handleMatch } = createMatchActions({
        selectedChannel, setLoading, setStatus, setStatusType, session, setDummyEpgAdded, setSearchResults,
        setSearchStatus, setEpgSearch, onEpgMatch, epgData, setAddedToGuide, setSelectedEpgId, fetchEpgData
    });

    /**
     * When channel changes, update search term and generate suggestions
     * Fixed to properly store matchedChannels in the session
     */
    useEffect(() => {
        if (!selectedChannel) return;

        // Clean up channel name for better matching
        let channelName = selectedChannel.name;
        // Remove provider prefixes like "US| " 
        channelName = channelName.replace(/^[A-Z]+\|\s+/i, '');
        // Set initial search term
        setEpgSearch(channelName);

        // Generate EPG ID suggestions based on channel name
        const suggestions = getEpgIdSuggestions(channelName, selectedChannel);
        if (suggestions) setSuggestedIds(suggestions);

        // Check if we already have a match for this channel
        // CRITICAL: Always pass the IPTV channel ID to fetchEpgData, NOT the EPG ID
        // The backend expects the IPTV channel ID and will look up the match in PostgreSQL
        const iptvChannelId = selectedChannel.id;

        console.log('[EPGMatcher] Channel changed:', {
            selectedChannel: selectedChannel,
            iptvChannelId: iptvChannelId,
            channelTvgId: selectedChannel.tvgId,
            channelTvgIdNested: selectedChannel.tvg?.id,
            channelEpgId: selectedChannel.epgId,
            hasEpgId: !!(selectedChannel.epgId || selectedChannel.tvg?.id),
            hasSession: !!session
        });

        // Always fetch EPG data using the IPTV channel ID
        // The backend will check if there's a match in epg_matches table
        if (session && iptvChannelId) {
            console.log('[EPGMatcher] Fetching EPG data for IPTV channel ID:', iptvChannelId);
            fetchEpgData(iptvChannelId);
        }
    }, [session, selectedChannel, matchedChannels]);

    const sortedSearchResults = () => sortSearchResults({ searchResults, resultFilter, resultSortMethod, epgSearch });

    // Handle search form submission
    const handleSearchSubmit = (e) => {
        e.preventDefault();
        if (epgSearch.trim()) {
            searchEpgChannels(epgSearch);
        }
    };

    return (
        <div className={compactMode ? "epg-matcher-container flex h-full flex-col overflow-hidden p-3" : "epg-matcher-container mt-6 rounded-2xl border border-slate-800 bg-slate-950/70 p-6 shadow-2xl"}>
            {/* ─── Header strip ─────────────────────────────────────
                Compact mono-caps label + inline chip for the IPTV
                channel being matched. Replaces the giant "EPG
                Information" h3 — every pixel of this panel matters,
                and the channel context is what the user needs to
                see while choosing a match. */}
            {!compactMode && (
                <div className="mb-4 flex items-center gap-3 border-b border-slate-800/80 pb-3">
                    <span className="inline-flex h-6 items-center rounded bg-cyan-500/[0.08] px-2 ring-1 ring-cyan-500/30 font-mono text-[10px] uppercase tracking-[0.22em] text-cyan-200">
                        EPG Match
                    </span>
                    {selectedChannel?.name && (
                        <span className="flex min-w-0 items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.16em] text-slate-500">
                            <span className="text-slate-700">›</span>
                            <span className="truncate text-slate-300">{selectedChannel.name}</span>
                        </span>
                    )}
                </div>
            )}

            {/* Show program data if available after a match */}
            {epgData && (
                <EpgProgramDisplay
                    key={epgData.channel?.id}
                    epgData={epgData}
                    currentProgram={currentProgram}
                    compactMode={compactMode}
                />
            )}

            {/* Error message */}
            {error && (
                <div className={compactMode ? "mb-3" : "mb-4"}>
                    <StatusDisplay message={error} type="error" />
                </div>
            )}

            {/* What the last action did, or why it failed */}
            {status && (
                <div className={compactMode ? "mb-3" : "mb-4"}>
                    <StatusDisplay message={status} type={statusType} />
                </div>
            )}

            {/* ─── Search bar + suggestions + post-match callout ────
                Trimmed-down search row (no surrounding card frame).
                The bordered results panel below provides enough
                visual structure on its own; an outer container here
                would just stack two cards. */}
            {!compactMode && (
                <SearchBar
                    handleSearchSubmit={handleSearchSubmit}
                    epgSearch={epgSearch}
                    setEpgSearch={setEpgSearch}
                    loading={loading}
                    suggestedIds={suggestedIds}
                    searchEpgChannels={searchEpgChannels}
                    epgData={epgData}
                    handleAddToGuide={handleAddToGuide}
                    selectedChannel={selectedChannel}
                    addedToGuide={addedToGuide}
                />
            )}

            {!compactMode && (
                <SearchResults
                    searching={searching}
                    searchResults={searchResults}
                    sortedSearchResults={sortedSearchResults}
                    resultFilter={resultFilter}
                    setResultFilter={setResultFilter}
                    resultSortMethod={resultSortMethod}
                    setResultSortMethod={setResultSortMethod}
                    epgSources={epgSources}
                    handleMatch={handleMatch}
                    searchStatus={searchStatus}
                    epgSearch={epgSearch}
                    dummyEpgAdded={dummyEpgAdded}
                    handleDummyEpgMatch={handleDummyEpgMatch}
                    selectedChannel={selectedChannel}
                    loading={loading}
                />
            )}
        </div>
    );
};

export default EPGMatcher;
