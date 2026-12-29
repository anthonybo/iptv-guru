/** Counts and top lists over in-memory guide sources. */
const logger = require('../../utils/logger');

/**
 * Generate a summary of all EPG data in the system
 * @param {Array} epgSources - Array of EPG source objects
 * @returns {Object} - Summary statistics of EPG data
 */
function generateEpgSummary(epgSources = []) {
    logger.info(`Generating EPG summary for ${epgSources.length} sources`);
    
    // Initialize summary object
    const summary = {
        totalSources: epgSources.length,
        totalChannels: 0,
        totalPrograms: 0,
        categories: {},
        countries: {},
        languages: {},
        channelsPerSource: {},
        programsPerSource: {},
        sourcesWithMostChannels: [],
        channelsWithMostPrograms: [],
        programTimespan: {
            earliest: null,
            latest: null,
            daysSpan: 0
        }
    };
    
    // Track the earliest and latest program dates across all sources
    let earliestDate = null;
    let latestDate = null;
    
    // Process each source
    epgSources.forEach(source => {
        if (!source || !source.channels) {
            return; // Skip invalid sources
        }
        
        const sourceId = source.url || 'unknown';
        const channelCount = source.channels.length || 0;
        summary.totalChannels += channelCount;
        summary.channelsPerSource[sourceId] = channelCount;
        
        let programCount = 0;
        
        // Process each channel in the source
        source.channels.forEach(channel => {
            if (!channel) return;
            
            // Count programs
            const channelPrograms = channel.programs || [];
            programCount += channelPrograms.length;
            
            // Track channel with program count
            if (channelPrograms.length > 0) {
                summary.channelsWithMostPrograms.push({
                    channelId: channel.id,
                    channelName: channel.name || channel.id,
                    sourceUrl: sourceId,
                    programCount: channelPrograms.length
                });
            }
            
            // Process each program for date range
            channelPrograms.forEach(program => {
                if (!program) return;
                
                // Track program timespan
                if (program.start) {
                    const startDate = new Date(program.start);
                    if (!isNaN(startDate.getTime())) {
                        if (!earliestDate || startDate < earliestDate) {
                            earliestDate = startDate;
                        }
                    }
                }
                
                if (program.stop) {
                    const endDate = new Date(program.stop);
                    if (!isNaN(endDate.getTime())) {
                        if (!latestDate || endDate > latestDate) {
                            latestDate = endDate;
                        }
                    }
                }
                
                // Count categories
                if (program.category) {
                    const category = program.category;
                    summary.categories[category] = (summary.categories[category] || 0) + 1;
                }
            });
            
            // Count channel metadata
            if (channel.country) {
                const country = channel.country;
                summary.countries[country] = (summary.countries[country] || 0) + 1;
            }
            
            if (channel.language) {
                const language = channel.language;
                summary.languages[language] = (summary.languages[language] || 0) + 1;
            }
            
            // Count categories from channel
            if (channel.categories && Array.isArray(channel.categories)) {
                channel.categories.forEach(category => {
                    if (category) {
                        summary.categories[category] = (summary.categories[category] || 0) + 1;
                    }
                });
            }
        });
        
        // Add program count for this source
        summary.programsPerSource[sourceId] = programCount;
        summary.totalPrograms += programCount;
        
        // Track source with channel count
        summary.sourcesWithMostChannels.push({
            url: sourceId,
            name: source.name || sourceId,
            channelCount: channelCount,
            programCount: programCount
        });
    });
    
    // Calculate program timespan
    if (earliestDate && latestDate) {
        summary.programTimespan.earliest = earliestDate.toISOString();
        summary.programTimespan.latest = latestDate.toISOString();
        
        // Calculate days span
        const timeDiff = latestDate.getTime() - earliestDate.getTime();
        summary.programTimespan.daysSpan = Math.ceil(timeDiff / (1000 * 3600 * 24));
    }
    
    // Sort results
    summary.sourcesWithMostChannels.sort((a, b) => b.channelCount - a.channelCount);
    summary.channelsWithMostPrograms.sort((a, b) => b.programCount - a.programCount);
    
    // Limit the arrays to top 10
    summary.sourcesWithMostChannels = summary.sourcesWithMostChannels.slice(0, 10);
    summary.channelsWithMostPrograms = summary.channelsWithMostPrograms.slice(0, 10);
    
    // Convert categories, countries, languages to sorted arrays
    summary.categoriesList = Object.entries(summary.categories)
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 20); // Top 20 categories
    
    summary.countriesList = Object.entries(summary.countries)
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 20); // Top 20 countries
    
    summary.languagesList = Object.entries(summary.languages)
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 20); // Top 20 languages
    
    logger.info(`EPG summary generated: ${summary.totalSources} sources, ${summary.totalChannels} channels, ${summary.totalPrograms} programs`);
    
    return summary;
}

module.exports = {
    generateEpgSummary
};
