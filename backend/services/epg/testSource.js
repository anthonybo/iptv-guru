/** Made-up guide source behind the test://epg address. */
const logger = require('../../utils/logger');

/**
 * Create a test EPG source with random data for development purposes
 * @param {number} channelCount - Number of test channels to create
 * @param {Object} options - Options for creating test data
 * @returns {Object} - Object containing test EPG data
 */
function createTestEpgSource(channelCount = 50, options = {}) {
    const channels = [];
    const genres = ['News', 'Sports', 'Entertainment', 'Movies', 'Kids', 'Music', 'Documentary', 'Science', 'Lifestyle'];
    const countries = ['US', 'UK', 'CA', 'AU', 'DE', 'FR', 'JP', 'BR', 'ES', 'IT'];
    
    logger.info(`Creating test EPG source with ${channelCount} channels`);
    
    // Create random channels
    for (let i = 0; i < channelCount; i++) {
        const channelId = `test_channel_${i + 1}`;
        const genre = genres[Math.floor(Math.random() * genres.length)];
        const country = countries[Math.floor(Math.random() * countries.length)];
        
        channels.push({
            id: channelId,
            name: `Test Channel ${i + 1}`,
            logo: `https://via.placeholder.com/150?text=Ch${i+1}`,
            group: genre,
            url: `#test_channel_${i + 1}`,
            epgChannelId: channelId,
            country: country,
            language: 'English',
            categories: [genre],
            programs: generateTestPrograms(channelId, 24) // 24 hours of test programs
        });
    }
    
    return {
        url: 'test://epg.source',
        name: 'Test EPG Source',
        description: 'Generated test data for development',
        channels: channels,
        lastUpdated: new Date().toISOString(),
        fromCache: false,
        success: true
    };
}

/**
 * Generate test program data for a channel
 * @private
 * @param {string} channelId - Channel ID to generate programs for
 * @param {number} hours - Number of hours of programming to generate
 * @returns {Array} - Array of program objects
 */
function generateTestPrograms(channelId, hours) {
    const programs = [];
    const now = new Date();
    const startTime = new Date(now);
    startTime.setHours(0, 0, 0, 0); // Start at beginning of day
    
    const programTitles = [
        'Morning News', 'Documentary', 'Movie: Action Heroes', 
        'Cooking Show', 'Science Hour', 'Sports Highlights',
        'Kids Cartoon', 'Evening News', 'Late Night Show',
        'Weather Update', 'Reality TV', 'Music Videos',
        'Nature Documentary', 'History Special', 'Comedy Hour'
    ];
    
    // Standard program durations in minutes
    const durations = [30, 60, 90, 120];
    
    let currentTime = new Date(startTime);
    const endDay = new Date(startTime);
    endDay.setHours(endDay.getHours() + hours);
    
    while (currentTime < endDay) {
        // Get random program details
        const titleIndex = Math.floor(Math.random() * programTitles.length);
        const durationIndex = Math.floor(Math.random() * durations.length);
        const duration = durations[durationIndex]; // in minutes
        
        const startTimeStr = currentTime.toISOString();
        const endTime = new Date(currentTime);
        endTime.setMinutes(endTime.getMinutes() + duration);
        const endTimeStr = endTime.toISOString();
        
        // Create program object
        programs.push({
            id: `${channelId}_prog_${programs.length + 1}`,
            title: programTitles[titleIndex],
            start: startTimeStr,
            stop: endTimeStr,
            description: `This is a test program description for ${programTitles[titleIndex]}`,
            category: getRandomCategory(),
            rating: Math.floor(Math.random() * 5) + 1,
            length: duration * 60, // length in seconds
            channelId: channelId
        });
        
        // Move current time forward
        currentTime = new Date(endTime);
    }
    
    return programs;
}

/**
 * Get a random program category for test data
 * @private
 * @returns {string} - Random category name
 */
function getRandomCategory() {
    const categories = [
        'News', 'Documentary', 'Movie', 'Series', 'Sports', 
        'Kids', 'Music', 'Arts', 'Education', 'Entertainment'
    ];
    return categories[Math.floor(Math.random() * categories.length)];
}

module.exports = {
    createTestEpgSource
};
