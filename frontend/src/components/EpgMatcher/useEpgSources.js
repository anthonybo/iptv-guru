import { useState, useCallback, useEffect } from 'react';

/**
 * The EPG source list of this session: loaded when the session changes, started if the
 * server does not know it yet, and reloaded on `refreshEpgSources`.
 */
export default function useEpgSources({ session, sessionId, onEpgMatch, setError, setStatus }) {
    const [epgSources, setEpgSources] = useState([]);
    const [loadingEpgSources, setLoadingEpgSources] = useState(false);

    // Create a function to ensure we have a valid unified session
    const ensureUnifiedSession = async () => {
        if (!sessionId) {
            console.log('No session ID, creating a new unified session...');
            try {
                const response = await fetch('/api/session/create-and-register', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    }
                });
                
                if (!response.ok) {
                    throw new Error(`Failed to create session: ${response.status} ${response.statusText}`);
                }
                
                const data = await response.json();
                console.log('Created new unified session:', data);
                
                // Update the session ID in parent component if onEpgMatch is available
                if (onEpgMatch) {
                    onEpgMatch(null, { sessionId: data.sessionId });
                }
                
                // Return the new session ID
                return data.sessionId;
            } catch (error) {
                console.error('Error creating unified session:', error);
                setError(`Failed to create EPG session: ${error.message}`);
                return null;
            }
        }
        
        return sessionId;
    };

    // Fetch available EPG sources
    const fetchEpgSources = useCallback(async () => {
        if (!session) {
            console.log("No session ID provided for EPG sources");
            return;
        }

        setLoadingEpgSources(true);
        try {
            console.log('Fetching EPG sources for session:', session);
            const response = await fetch(`/api/epg/${session}/sources?_t=${Date.now()}`);
            
            if (!response.ok) {
                console.log('Failed to load EPG sources, initializing session...');
                await loadEpgData();
                return;
            }
            
            const data = await response.json();
            
            // Check if sources is an array property or direct array
            const sourcesToUse = data.sources || data;
            
            if (Array.isArray(sourcesToUse) && sourcesToUse.length > 0) {
                console.log('Loaded EPG sources directly:', sourcesToUse);
                setEpgSources(sourcesToUse);
            } else {
                console.log('No EPG sources found in response:', data);
                    await loadEpgData();
            }
        } catch (error) {
            console.error('Error fetching EPG sources:', error);
            await loadEpgData();
        } finally {
            setLoadingEpgSources(false);
        }
    }, [session]);
    
    // Function to load EPG data from sources
    // (`sid` is given when the session was only just created, before this renders with it)
    const loadEpgData = async (sid = session) => {
        if (!sid) {
            sid = await ensureUnifiedSession();
            if (!sid) {
                throw new Error('Failed to create session for EPG loading');
            }
        }
        
        setStatus('Loading EPG data sources...');
        
        try {
            // First try to load EPG sources from the server
            const sourcesResponse = await fetch(`/api/epg/${sid}/sources?_t=${Date.now()}`);
            
            if (!sourcesResponse.ok) {
                // If that fails, try to initialize the EPG session
                console.log('No EPG sources found, initializing EPG session first...');
                
                // First try simple initialization without loading everything
                const initResponse = await fetch(`/api/epg/init`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                    body: JSON.stringify({ sessionId: sid })
                });
                
                if (!initResponse.ok) {
                    throw new Error(`Failed to initialize EPG session: ${initResponse.status} ${initResponse.statusText}`);
                }
                
                console.log('EPG session initialized, loading sources...');
                
                // Now try to fetch sources again
                const sourcesRetryResponse = await fetch(`/api/epg/${sid}/sources?_t=${Date.now()}`);
                
                if (!sourcesRetryResponse.ok) {
                    throw new Error(`Failed to load EPG sources after initialization: ${sourcesRetryResponse.status} ${sourcesRetryResponse.statusText}`);
                }
                
                const sourcesData = await sourcesRetryResponse.json();
                
                if (sourcesData && sourcesData.sources) {
                    console.log('Loaded EPG sources after initialization:', sourcesData.sources);
                    setEpgSources(sourcesData.sources);
                    return sourcesData.sources;
                }
            } else {
                // We got sources directly
                const sourcesData = await sourcesResponse.json();
                
                if (sourcesData && sourcesData.sources) {
                    console.log('Loaded EPG sources directly:', sourcesData.sources);
                    setEpgSources(sourcesData.sources);
                    return sourcesData.sources;
                }
            }
            
            // If we reach here, we couldn't load sources the standard way - try one more approach
            console.log('Attempting to load EPG data directly...');
            
            // Try to load a specific source to trigger the backend to initialize
            const loadResponse = await fetch(`/api/epg/${sid}/load`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ 
                    source: {
                        url: 'all',
                        forceRefresh: false,
                        maxChannels: 0 // No limit
                    }
                })
            });
            
            if (!loadResponse.ok) {
                throw new Error(`Failed to load EPG data: ${loadResponse.status} ${loadResponse.statusText}`);
            }
            
            const loadData = await loadResponse.json();
            console.log('EPG data load response:', loadData);
            
            // Try to get sources one more time
            const sourcesAfterLoadResponse = await fetch(`/api/epg/${sid}/sources?_t=${Date.now()}`);
            
            if (!sourcesAfterLoadResponse.ok) {
                throw new Error(`Still failed to load EPG sources: ${sourcesAfterLoadResponse.status} ${sourcesAfterLoadResponse.statusText}`);
            }
            
            const sourcesAfterLoadData = await sourcesAfterLoadResponse.json();
            
            if (sourcesAfterLoadData && sourcesAfterLoadData.sources) {
                console.log('Loaded EPG sources after direct load:', sourcesAfterLoadData.sources);
                setEpgSources(sourcesAfterLoadData.sources);
                return sourcesAfterLoadData.sources;
            }
            
            throw new Error('Failed to load EPG sources despite multiple attempts');
        } catch (error) {
            console.error('Error loading EPG data:', error);
            setError(`Error loading EPG data: ${error.message}`);
            throw error; // Re-throw to allow caller to handle
        } finally {
            setStatus('');
        }
    };

    useEffect(() => {
        // Reset polling count and fetch immediately when session changes
        if (session) {
            console.log("Session changed, fetching EPG sources once");
            fetchEpgSources();
        }
        
        // Clear any previous debounce timers
        return () => {
            if (window.epgSourceDebounceTimer) {
                clearTimeout(window.epgSourceDebounceTimer);
            }
        };
    }, [session, fetchEpgSources]);

    // Add event to allow manual refreshing with debounce
    useEffect(() => {
        const triggerEpgSourceFetch = () => {
            if (window.epgSourceDebounceTimer) {
                clearTimeout(window.epgSourceDebounceTimer);
            }
            
            if (!loadingEpgSources) {
                window.epgSourceDebounceTimer = setTimeout(() => {
                    console.log("Debounced EPG source fetch triggered");
        fetchEpgSources();
                }, 2000); // Increased debounce to 2 seconds
            }
        };
        
        window.addEventListener('refreshEpgSources', triggerEpgSourceFetch);
        
        return () => {
            window.removeEventListener('refreshEpgSources', triggerEpgSourceFetch);
            if (window.epgSourceDebounceTimer) {
                clearTimeout(window.epgSourceDebounceTimer);
            }
        };
    }, [fetchEpgSources, loadingEpgSources]);

    return { epgSources, setEpgSources, ensureUnifiedSession, loadEpgData };
}
