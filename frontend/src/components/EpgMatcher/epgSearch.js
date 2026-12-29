import axios from 'axios';

/**
 * Search the EPG channels of this session, best match first.
 */
export function createEpgSearch({
    session, setSearchStatus, setSearching, setSearchResults, ensureUnifiedSession, setSession,
    loadEpgData
}) {
    // Search for channels in the EPG database using the session
    const searchEpgChannels = async (term) => {
        // Don't search if no term provided
        if (!term || term.trim().length < 2) {
            setSearchStatus('Please enter at least 2 characters to search');
            return;
        }
        
        setSearching(true);
        setSearchStatus(`Searching for "${term}"...`);
        setSearchResults([]);

        try {
            // Ensure we have a session first
            let sid = session;
            if (!sid) {
                sid = await ensureUnifiedSession();
                if (!sid) throw new Error('Could not start a session');
                setSession(sid);
            }

            // Load EPG sources if needed
            await loadEpgData(sid);

            const response = await axios.get(
                `/api/epg/${sid}/search?term=${encodeURIComponent(term)}&_t=${Date.now()}`
            );
            const results = response.data?.results;
            if (!Array.isArray(results)) throw new Error('Unexpected response from the server');

            // `score` carries the backend's ranking: without it "Best Match" falls back to
            // alphabetical, and "ACC Network" tops a "USA NHL Network" search.
            setSearchResults(results.map(result => ({
                id: result.id || result.channelId || '',
                name: result.name || result.channelName || result.display_name || '',
                icon: result.icon || result.logo || '',
                source_name: result.source_name || 'Unknown',
                source_id: result.source_id || '',
                score: typeof result.score === 'number' ? result.score : null,
                programCount: result.programCount ?? result.program_count ?? 0,
                currentProgram: result.currentProgram || result.current_program || null,
                title: result.title || (result.currentProgram && result.currentProgram.title) || null
            })));
            setSearchStatus(results.length === 0 ? `No results found for "${term}"` : `Found ${results.length} results for "${term}"`);
        } catch (error) {
            console.error('Error searching EPG channels:', error);
            setSearchStatus(`Search failed: ${error.message}`);
        } finally {
            setSearching(false);
        }
    };

    return { searchEpgChannels };
}
