import apiClient from '../../utils/apiClient';
import { findCurrentProgram } from './format';

/**
 * Load the guide the server has for one IPTV channel.
 */
export function createEpgDataLoader({
    setLoading, setError, session, setEpgData, setEpgSources, setCurrentProgram, setSourceInfo
}) {
    // Fetch EPG data for a specific channel ID
    const fetchEpgData = async (epgId) => {
        setLoading(true);
        setError(null);
        
        // Ensure we always have a string channelId, regardless of input format
        let channelId;
        if (epgId === null || epgId === undefined) {
            setError('Invalid EPG ID provided');
            setLoading(false);
            return;
        } else if (typeof epgId === 'object') {
            // Extract ID from object, with multiple fallbacks
            channelId = epgId.epgId || epgId.id || '';
            console.log(`Extracted channel ID from object: ${channelId}`, epgId);
        } else {
            // Convert to string if it's a primitive value
            channelId = String(epgId);
        }
        
        if (!channelId) {
            setError('Invalid EPG ID provided: No channel ID found');
            setLoading(false);
            return;
        }
        
        console.log(`Fetching EPG data for ID: ${channelId}`);

        try {
            const url = `/epg/${session}?channelId=${encodeURIComponent(channelId)}`;
            console.log(`Making EPG data request to: ${url}`);

            const response = await apiClient.get(url);
            
            console.log('EPG Data response status:', response.status);
            console.log('EPG Data response headers:', response.headers);
            
            if (response.data && response.data.success) {
                console.log('EPG Data response:', response.data);
                setEpgData(response.data);
                
                // Extract source information
                if (response.data.sources && Array.isArray(response.data.sources)) {
                    setEpgSources(response.data.sources);
                }

                // Use current program from backend (more reliable than frontend detection)
                const programs = response.data.programs || [];
                const currentProgram = response.data.currentProgram || findCurrentProgram(programs);
                setCurrentProgram(currentProgram);

                // Set source information for the current channel
                if (response.data.channel && response.data.channel.source_name) {
                    setSourceInfo({
                        name: response.data.channel.source_name,
                        id: response.data.channel.source_id,
                        programCount: programs.length
                    });
                }

                // Auto-scroll to current program after data loads
                if (currentProgram) {
                    setTimeout(() => {
                        const currentProgramElement = document.querySelector('[data-current-program="true"]');
                        if (currentProgramElement) {
                            currentProgramElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }
                    }, 100);
                }

                setError(null);
            } else {
                console.error('EPG Data error response:', response.data);
                const errorMsg = response.data?.error || 'Failed to fetch EPG data';
                setError(errorMsg);
                setEpgData(null);
                
                // Log more detailed error information
                if (response.data) {
                    console.error('EPG error details:', {
                        error: response.data.error,
                        channelId,
                        success: response.data.success,
                        message: response.data.message,
                    });
                }
            }
        } catch (error) {
            console.error('Error fetching EPG data:', error);
            let errorMessage = `Error: ${error.message}`;
            
            // Add more details for axios errors
            if (error.response) {
                errorMessage += ` (Status: ${error.response.status})`;
                console.error('EPG error response data:', error.response.data);
            }
            
            setError(errorMessage);
            setEpgData(null);
        } finally {
            setLoading(false);
        }
    };

    return { fetchEpgData };
}
