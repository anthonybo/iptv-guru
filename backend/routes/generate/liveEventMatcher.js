// Does a placeholder programme air while one of these games is on, and is it that game?

// Robust tokenization system for matching
const STOP_WORDS = new Set(['vs', 'at', 'v', '@', 'the', 'a', 'an', 'and', 'or', 'of', 'game', 'next', 'live', 'team', 'match', 'vs.']);
const MASCOTS = new Set([
  'aggies', 'anteaters', 'bears', 'bruins', 'bulldogs', 'cardinals', 'cougars', 'crimson', 'tide',
  'ducks', 'eagles', 'falcons', 'gators', 'hawkeyes', 'huskies', 'jayhawks', 'knights', 'lions',
  'longhorns', 'mountaineers', 'musketeers', 'nittany', 'panthers', 'razorbacks', 'rebels',
  'seminoles', 'sooners', 'spartans', 'sun', 'devils', 'tar', 'heels', 'terrapins', 'tigers', 'trojans',
  'utes', 'volunteers', 'wildcats', 'wolverines', 'badgers', 'buckeyes', 'cornhuskers', 'cyclones',
  'fighting', 'irish', 'golden', 'hokies', 'horned', 'frogs', 'hurricanes', 'orange', 'orangemen',
  'red', 'raiders', 'scarlet', 'demon', 'deacons', 'blue', 'gamecocks', 'hoosiers',
  'boilermakers', 'gophers', 'huskers', 'thundering', 'herd', 'mean', 'green', 'hawks',
  'chanticleers', 'ragin', 'cajuns', 'warhawks', 'foxes', 'gaels', 'flames', 'blackhawks',
  'fc', 'cf', 'united', 'city', 'town', 'hotspur', 'wanderers', 'athletic', 'rovers'
]);

// Common 2-letter abbreviations that should be kept (soccer clubs, cities)
const VALID_SHORT_TOKENS = new Set(['fc', 'ac', 'dc', 'la', 'ny', 'sf', 'kc']);

// Tokenize text into significant words
const tokenize = (text) => {
  if (!text) return [];

  // Convert to lowercase, remove punctuation, split into words
  const words = text.toLowerCase()
    .replace(/[^\w\s]/g, ' ')  // Replace punctuation with spaces
    .split(/\s+/)               // Split on whitespace
    .filter(word => {
      // Keep words with 3+ chars, OR 2-char words in the valid short tokens list
      return (word.length >= 3 || VALID_SHORT_TOKENS.has(word)) && word.length > 0;
    })
    .filter(word => !STOP_WORDS.has(word))  // Remove stop words
    .filter(word => !MASCOTS.has(word))  // Remove mascots
    .filter(word => !/^\d+$/.test(word));  // Remove pure numbers

  return words;
};

/** A matcher over the given events: (programTitle, channelName, startMs, stopMs) => boolean. */
function createLiveEventMatcher(liveEvents) {
  // Robust token-based matching for live events
  const matchesLiveEvent = (programTitle, channelName, programStartTime, programStopTime) => {

    if (liveEvents.length === 0) {
      return false;
    }

    const titleTokens = tokenize(programTitle);
    const channelTokens = tokenize(channelName);

    // Check if program time overlaps with any live event
    for (const event of liveEvents) {
      const homeTeam = event.home_team || '';
      const awayTeam = event.away_team || '';
      const eventStart = new Date(event.event_start).getTime();
      const eventEnd = new Date(event.event_end).getTime();


      // MUST have true time overlap (not just touching at a boundary)
      const programOverlapsEvent = programStartTime && programStopTime &&
        (programStartTime < eventEnd && programStopTime > eventStart);


      if (!programOverlapsEvent) {
        continue; // Skip if program doesn't air when event is live
      }

      // Tokenize team names
      const homeTokens = tokenize(homeTeam);
      const awayTokens = tokenize(awayTeam);


      // METHOD 1: Token-based title matching
      // Check if significant words from BOTH teams appear in the title
      if (titleTokens.length > 0 && homeTokens.length > 0 && awayTokens.length > 0) {
        // Count how many tokens from each team appear in the title
        const homeMatches = homeTokens.filter(token => titleTokens.includes(token)).length;
        const awayMatches = awayTokens.filter(token => titleTokens.includes(token)).length;


        // Smart threshold: require at least 1 token match, or 50% of tokens for multi-word teams
        // This prevents false matches while still handling variations
        // Examples:
        // - "Chicago" (1 token) -> need 1 match
        // - "UC Davis" (2 tokens) -> need 1 match (50% of 2)
        // - "North Carolina" (2 tokens) -> need 1 match
        // - "Tampa Bay Lightning" (3 tokens after filtering) -> need 2 matches (50% of 3, rounded up)
        const homeThreshold = Math.max(1, Math.ceil(homeTokens.length * 0.5));
        const awayThreshold = Math.max(1, Math.ceil(awayTokens.length * 0.5));


        if (homeMatches >= homeThreshold && awayMatches >= awayThreshold) {
          return true;
        }
      }

      // METHOD 2: Channel-based matching
      // Only apply to dedicated sports channels to avoid false matches on city names
      // (e.g., "FOX PHOENIX" shouldn't match "Green Bay Phoenix" team)
      const isSportsChannel = /\b(nhl|nba|mlb|nfl|espn|sports?|team|hockey|basketball|football|baseball|soccer)\b/i.test(channelName);


      if (isSportsChannel && channelTokens.length > 0) {
        const titleLower = programTitle.toLowerCase();
        // Expanded placeholder detection to catch more variations
        const isPlaceholder = /\b(next\s+game|upcoming|coming\s+up|scheduled|preview|pre-?game|post-?game)\b/i.test(titleLower);


        // Only match if it's not a placeholder program
        if (!isPlaceholder) {
          const homeInChannel = homeTokens.some(token => channelTokens.includes(token));
          const awayInChannel = awayTokens.some(token => channelTokens.includes(token));


          if (homeInChannel || awayInChannel) {
            return true;
          }
        }
      }
    }

    return false;
  };

  return matchesLiveEvent;
}

module.exports = { createLiveEventMatcher };
