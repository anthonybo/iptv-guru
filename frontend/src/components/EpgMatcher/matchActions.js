import apiClient from '../../utils/apiClient';

/**
 * The three ways to save a match: a search result, a dummy guide, or the guide already shown.
 * `channel.id` is what goes to the database; `tvgId` is only a hint. None of them calls the
 * parent back, since the request itself saves the match.
 */
export function createMatchActions({
    selectedChannel, setLoading, setStatus, setStatusType, session, setDummyEpgAdded, setSearchResults,
    setSearchStatus, setEpgSearch, onEpgMatch, epgData, setAddedToGuide, setSelectedEpgId, fetchEpgData
}) {
    // Handle creating a dummy EPG match
    const handleDummyEpgMatch = async () => {
        if (!selectedChannel) return;

        console.log('Creating dummy EPG match for channel:', selectedChannel);

        // Set loading state
        setLoading(true);
        setStatus('Adding channel with dummy EPG...');
        setStatusType('info');

        // Create a dummy EPG channel with the channel's name as the ID
        const dummyEpgChannel = {
            id: `dummy_${selectedChannel.id || selectedChannel.tvgId || Date.now()}`,
            name: selectedChannel.name,
            icon: selectedChannel.logo || selectedChannel.tvgLogo || null,
            source_name: 'Dummy EPG',
            source_id: 'dummy'
        };

        // Format the M3U channel
        // IMPORTANT: Use channel.id (actual database ID like xtream_541950) NOT tvgId (EPG hint)
        const m3uChannel = {
            id: selectedChannel.id || selectedChannel.tvgId || '',
            name: selectedChannel.name || '',
            logo: selectedChannel.logo || selectedChannel.tvgLogo || null,
            url: selectedChannel.url || '',
            group: selectedChannel.groupTitle || selectedChannel.group || '',
            sourceId: selectedChannel.sourceId || null
        };

        console.log('Creating dummy match:', { dummyEpgChannel, m3uChannel });

        try {
            // Call the match endpoint with useDummyEpg=true (using apiClient for auth token)
            const response = await apiClient.post(`/epg/${session}/match`, {
                epgChannel: dummyEpgChannel,
                m3uChannel: m3uChannel,
                useDummyEpg: true
            });

            console.log('Dummy match saved:', response.data);

            // Update status with success message
            setStatus(`✓ Successfully added "${m3uChannel.name}" with dummy EPG! Go to IPTV Editor to see it.`);
            setStatusType('success');
            setDummyEpgAdded(true);

            // Clear search
            setSearchResults([]);
            setSearchStatus('');
            setEpgSearch('');

            // Trigger a refresh of matched channels in App.js
            window.dispatchEvent(new CustomEvent('refreshMatchedChannels'));

            // Also trigger EPG data refresh for the player view
            // This ensures IPTVPlayer re-fetches EPG data with the new match
            window.dispatchEvent(new CustomEvent('epgMatchUpdated', {
                detail: {
                    iptvChannelId: m3uChannel.id,
                    epgChannelId: 'dummy'  // Dummy EPG uses a special ID
                }
            }));

            // DON'T call onEpgMatch callback - it would trigger a duplicate match
            // The channel is already saved to the database, just update UI state if needed
        } catch (error) {
            console.error('Error creating dummy match:', error.response || error);
            setStatus(`Failed to add dummy EPG: ${error.response?.data?.error || error.message}`);
            setStatusType('error');
        } finally {
            setLoading(false);
        }
    };

    // Handle adding channel to Guide/IPTV Editor
    const handleAddToGuide = async () => {
        if (!selectedChannel) return;

        console.log('Adding channel to Guide:', selectedChannel);

        // Check if there's EPG data available
        if (!epgData || !epgData.channel) {
            setStatus('Please match this channel to an EPG source first, or use "Use Dummy EPG" to add without EPG data.');
            setStatusType('error');
            return;
        }

        // Set loading state
        setLoading(true);
        setStatus('Adding channel to Guide...');
        setStatusType('info');

        // Format the EPG channel from current EPG data
        const epgChannel = {
            id: epgData.channel.id || epgData.channel.channelId || '',
            name: epgData.channel.name || epgData.channel.channelName || '',
            icon: epgData.channel.icon || epgData.channel.logo || null,
            source_name: epgData.channel.source_name || epgData.channel.sourceName || 'Unknown',
            source_id: epgData.channel.source_id || epgData.channel.sourceId || ''
        };

        // Format the M3U channel
        // IMPORTANT: Use channel.id (actual database ID like xtream_541950) NOT tvgId (EPG hint)
        const m3uChannel = {
            id: selectedChannel.id || selectedChannel.tvgId || '',
            name: selectedChannel.name || '',
            logo: selectedChannel.logo || selectedChannel.tvgLogo || null,
            url: selectedChannel.url || '',
            group: selectedChannel.groupTitle || selectedChannel.group || '',
            sourceId: selectedChannel.sourceId || null
        };

        console.log('Adding to Guide:', { epgChannel, m3uChannel, selectedChannelDebug: selectedChannel });

        try {
            // Call the match endpoint to save (using apiClient for auth token)
            const response = await apiClient.post(`/epg/${session}/match`, {
                epgChannel: epgChannel,
                m3uChannel: m3uChannel,
                useDummyEpg: false
            });

            console.log('Channel added to Guide:', response.data);

            // Update status with success message
            setStatus(`✓ Successfully added "${m3uChannel.name}" to Guide! Check IPTV Editor to see it.`);
            setStatusType('success');
            setAddedToGuide(true);

        } catch (error) {
            console.error('Error adding channel to Guide:', error.response || error);
            setStatus(`Failed to add to Guide: ${error.response?.data?.error || error.message}`);
            setStatusType('error');
        } finally {
            setLoading(false);
        }
    };

    // Handle EPG match selection
    const handleMatch = (result) => {
        if (!result) return;

        console.log('Handling match with result:', result);
        
        // Format the EPG channel info with all required properties
        const epgChannel = {
            id: result.id || result.channelId || '',
            name: result.name || result.channelName || '',
            icon: result.icon || result.logo || null,
            source_name: result.source_name || result.sourceName || 'Unknown',
            source_id: result.sourceId || result.source_id || ''
        };
        
        console.log('Formatted EPG channel:', epgChannel);
        
        // Set the selected EPG ID for UI highlighting
        setSelectedEpgId(epgChannel.id);
        
        // Update matched channels if a channel is selected
        if (selectedChannel && onEpgMatch) {
            try {
                // Format the M3U channel info with all required properties
                const m3uChannel = {
                    id: selectedChannel.id || selectedChannel.tvgId || '', // CRITICAL: id first (database ID), tvgId second (EPG hint)
                    name: selectedChannel.name || '',
                    logo: selectedChannel.logo || selectedChannel.tvgLogo || null,
                    url: selectedChannel.url || '',
                    group: selectedChannel.groupTitle || selectedChannel.group || '',
                    sourceId: selectedChannel.sourceId || null
                };

                console.log('Formatted M3U channel:', m3uChannel);

                // Detailed logging for debugging
                console.log('Matching channels with full details:', {
                    epgChannel: epgChannel,
                    m3uChannel: m3uChannel,
                    selectedChannel: selectedChannel
                });

                // Call the match endpoint on the backend (using apiClient for auth token)
                apiClient.post(`/epg/${session}/match`, {
                    epgChannel,
                    m3uChannel
                })
                .then(response => {
                    console.log('Match saved:', response.data);

                    // Clear search results
                    setSearchResults([]);
                    setSearchStatus('');

                    // Update status
                    setStatus(`Successfully matched ${m3uChannel.name} to ${epgChannel.name} from ${epgChannel.source_name || 'unknown source'}`);
                    setStatusType('success');

                    // Trigger a refresh of matched channels in App.js
                    // Dispatch custom event so App.js can refresh its matchedChannels state
                    window.dispatchEvent(new CustomEvent('refreshMatchedChannels'));

                    // Also trigger EPG data refresh for the player view
                    // This ensures IPTVPlayer re-fetches EPG data with the new match
                    window.dispatchEvent(new CustomEvent('epgMatchUpdated', {
                        detail: {
                            iptvChannelId: m3uChannel.id,
                            epgChannelId: epgChannel.id
                        }
                    }));
                })
                .catch(error => {
                    console.error('Error saving match:', error.response || error);
                    const errorDetails = error.response?.data?.error || error.message;
                    console.error('Match error details:', errorDetails);

                    setStatus(`Failed to match: ${errorDetails}`);
                    setStatusType('error');
                });

                // DON'T call onEpgMatch callback - it would trigger a duplicate match
                // The match is already saved to the database by the API call above
                // Instead, we dispatch a custom event to trigger a refresh
            } catch (error) {
                console.error('Error updating matched channels in session', error);
                setStatus(`Failed to match: ${error.message}`);
                setStatusType('error');
            }
        }

        // Re-fetch EPG data using the IPTV channel ID — NOT the EPG
        // channel ID. The backend's /epg/:session?channelId=… endpoint
        // looks up the saved match (epg_matches table) by IPTV channel
        // id and returns the linked EPG channel's programs. Passing
        // the EPG id directly skips that lookup and falls into a path
        // that returns {channelInfo:null, programs:[]} — exactly the
        // bug visible in backend logs around 07:57:43, where the
        // EpgProgramDisplay then renders nothing because it gates on
        // epgData.channel which is null.
        const iptvIdForFetch =
            (selectedChannel && (selectedChannel.id || selectedChannel.tvgId))
            || epgChannel.id;
        fetchEpgData(iptvIdForFetch);
    };

    return { handleDummyEpgMatch, handleAddToGuide, handleMatch };
}
