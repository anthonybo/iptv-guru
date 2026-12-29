// Sort search results based on selected method
export function sortSearchResults({ searchResults, resultFilter, resultSortMethod, epgSearch }) {
    if (!searchResults || !searchResults.length) return [];

    // Filter results first if there's a filter active
    let filtered = searchResults;
    if (resultFilter && resultFilter.trim() !== '') {
        const filterLower = resultFilter.toLowerCase().trim();
        filtered = searchResults.filter(result => {
            // Build a comprehensive search text from all available fields
            const searchableText = [
                // Channel info
                result.channelName || result.name || '',
                result.channelId || result.id || '',
                // Source info
                result.sourceId || result.source || '',
                // Program info
                result.title || '',
                result.desc || result.description || '',
                // Categories as a string
                Array.isArray(result.categories) 
                    ? result.categories.map(c => typeof c === 'string' ? c : c.name || '').join(' ')
                    : ''
            ].join(' ').toLowerCase();
            
            // Check if any token in the filter matches
            const filterTokens = filterLower.split(/\s+/);
            return filterTokens.every(token => searchableText.includes(token));
        });
    }

    // Sort the filtered results
    return filtered.sort((a, b) => {
        if (resultSortMethod === 'name') {
            return (a.channelName || a.name || '').localeCompare(b.channelName || b.name || '');
        } else if (resultSortMethod === 'programs') {
            return (b.programCount || 0) - (a.programCount || 0);
        } else if (resultSortMethod === 'match' || resultSortMethod === 'score') {
            // If we have explicit scores, use them
            if (typeof b.score === 'number' && typeof a.score === 'number') {
                return b.score - a.score;
            }
            // Otherwise sort by proximity of the search term to channel name
            const searchLower = epgSearch.toLowerCase();
            const aName = (a.channelName || a.name || '').toLowerCase();
            const bName = (b.channelName || b.name || '').toLowerCase();
            
            // Exact match gets highest priority
            if (aName === searchLower && bName !== searchLower) return -1;
            if (bName === searchLower && aName !== searchLower) return 1;
            
            // Starts with gets second priority
            if (aName.startsWith(searchLower) && !bName.startsWith(searchLower)) return -1;
            if (bName.startsWith(searchLower) && !aName.startsWith(searchLower)) return 1;
            
            // Contains gets third priority
            if (aName.includes(searchLower) && !bName.includes(searchLower)) return -1;
            if (bName.includes(searchLower) && !aName.includes(searchLower)) return 1;
            
            // Default to alphabetical
            return aName.localeCompare(bName);
        }
        return 0;
    });
}
