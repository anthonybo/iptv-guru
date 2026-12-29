/** Search over in-memory guide sources. The guide itself is searched in Postgres. */
const logger = require('../../utils/logger');

/**
 * Search for programs across all EPG sources matching a search term
 * @param {Array} epgSources - Array of EPG sources to search
 * @param {string} searchTerm - The search term to look for
 * @param {Object} options - Search options
 * @param {number} [options.limit=100] - Maximum number of results to return
 * @param {boolean} [options.includeFuture=true] - Whether to include future programs
 * @param {boolean} [options.includePast=false] - Whether to include past programs
 * @returns {Array} - Array of matching programs with channel info
 */
function searchEpg(epgSources, searchTerm, options = {}) {
    const defaultOptions = {
        limit: 100,
        includeFuture: true,
        includePast: false,
        categoryFilter: null,
        channelFilter: null
    };
    
    const mergedOptions = { ...defaultOptions, ...options };
    logger.info(`Searching EPG for '${searchTerm}' with options: ${JSON.stringify(mergedOptions)}`);
    
    if (!searchTerm || searchTerm.trim().length === 0) {
        logger.warn('Empty search term provided for EPG search');
        return [];
    }
    
    if (!epgSources || !Array.isArray(epgSources) || epgSources.length === 0) {
        logger.warn('No EPG sources provided for search');
        return [];
    }
    
    // Create search tokens for the term
    const searchTokens = createSearchTokens(searchTerm);
    const now = new Date();
    const results = [];
    
    // Search through all sources and their channels
    for (const source of epgSources) {
        if (!source || !source.channels || !Array.isArray(source.channels)) {
            continue;
        }
        
        // Iterate through each channel in the source
        for (const channel of source.channels) {
            // Handle case where channel has no programs array
            if (!channel) continue;
            
            // Check if channel name matches search term - add channel-level match
            const channelName = channel.name || channel.id || '';
            const channelNameTokens = createSearchTokens(channelName);
            const channelMatches = searchTokens.some(token => 
                channelNameTokens.includes(token) || 
                channelName.toLowerCase().includes(token)
            );
            
            if (channelMatches) {
                results.push({
                    channelId: channel.id || 'unknown',
                    channelName: channelName,
                    channelLogo: channel.icon || channel.logo || null,
                    sourceUrl: source.url || 'unknown',
                    sourceName: source.name || source.url || 'Unknown Source',
                    title: `Channel: ${channelName}`,
                    category: 'Channel',
                    isChannel: true,
                    highlight: searchTerm
                });
                
                // Check if we've reached the limit
                if (results.length >= mergedOptions.limit) {
                    logger.info(`EPG search limit of ${mergedOptions.limit} reached`);
                    return results;
                }
            }
            
            // Skip program search if no programs array
            if (!channel.programs || !Array.isArray(channel.programs)) {
                continue;
            }
            
            // Apply channel filter if specified
            if (mergedOptions.channelFilter && 
                channel.id !== mergedOptions.channelFilter &&
                channel.name !== mergedOptions.channelFilter) {
                continue;
            }
            
            // Iterate through each program in the channel
            for (const program of channel.programs) {
                if (!program || !program.title) {
                    continue;
                }
                
                // Check program time criteria
                const startTime = program.start ? new Date(program.start) : null;
                const endTime = program.stop ? new Date(program.stop) : null;
                
                if (startTime) {
                    // Skip past programs if not including past
                    if (!mergedOptions.includePast && endTime && endTime < now) {
                        continue;
                    }
                    
                    // Skip future programs if not including future
                    if (!mergedOptions.includeFuture && startTime > now) {
                        continue;
                    }
                }
                
                // Apply category filter if specified
                if (mergedOptions.categoryFilter && 
                    program.category !== mergedOptions.categoryFilter) {
                    continue;
                }
                
                // Check if program matches the search term
                let matches = false;
                
                // Check program title
                const titleTokens = createSearchTokens(program.title);
                if (searchTokens.some(token => titleTokens.includes(token))) {
                    matches = true;
                }
                
                // Check program description if not matched by title
                if (!matches && program.description) {
                    const descTokens = createSearchTokens(program.description);
                    if (searchTokens.some(token => descTokens.includes(token))) {
                        matches = true;
                    }
                }
                
                // Add to results if matched
                if (matches) {
                    results.push({
                        channelId: channel.id,
                        channelName: channel.name || channel.id,
                        channelLogo: channel.icon || channel.logo || null,
                        sourceUrl: source.url || 'unknown',
                        sourceName: source.name || source.url || 'Unknown Source',
                        program: {
                            ...program,
                            channelId: channel.id
                        }
                    });
                    
                    // Check if we've reached the limit
                    if (results.length >= mergedOptions.limit) {
                        logger.info(`EPG search limit of ${mergedOptions.limit} reached`);
                        return results;
                    }
                }
            }
        }
    }
    
    // Sort results by start time
    results.sort((a, b) => {
        // First sort channels to the top
        if (a.isChannel && !b.isChannel) return -1;
        if (!a.isChannel && b.isChannel) return 1;
        
        // For programs, sort by start time
        if (!a.program || !a.program.start) return 1;
        if (!b.program || !b.program.start) return -1;
        
        const aStart = new Date(a.program.start);
        const bStart = new Date(b.program.start);
        
        return aStart - bStart;
    });
    
    logger.info(`EPG search for '${searchTerm}' returned ${results.length} results`);
    return results;
}

/**
 * Create search tokens from a search term
 * @param {string} term - The search term to tokenize
 * @returns {Array} - Array of normalized search tokens
 */
function createSearchTokens(term) {
    if (!term || typeof term !== 'string') {
        return [];
    }
    
    // Convert to lowercase and remove special characters
    const normalized = term.toLowerCase()
        .replace(/[^\w\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    
    // Split into tokens and filter out short tokens
    return normalized.split(' ')
        .filter(token => token.length > 1)
        .map(token => token.trim());
}

module.exports = {
    searchEpg
};
