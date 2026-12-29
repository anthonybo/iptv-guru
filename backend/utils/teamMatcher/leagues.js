const { scrub, wordContains } = require('./text');

// Keyword sets for league context. Same idea as channelScoring.js but
// kept local so the two matchers can evolve independently.
const LEAGUE_KEYWORDS = {
  mls: ['mls'],
  nhl: ['nhl'],
  ahl: ['ahl'],
  nba: ['nba'],
  wnba: ['wnba'],
  nfl: ['nfl'],
  mlb: ['mlb'],
  ncaa: ['ncaa', 'college'],
  cfb: ['cfb'],
  cbb: ['cbb'],
  epl: ['epl', 'premier league'],
  laliga: ['la liga', 'laliga'],
  seriea: ['serie a'],
  bundesliga: ['bundesliga'],
  ucl: ['champions league', 'ucl'],
  uel: ['europa league', 'uel'],
  qmjhl: ['qmjhl']
};

const LEAGUE_SPORT = {
  mls: 'soccer', epl: 'soccer', laliga: 'soccer', seriea: 'soccer',
  bundesliga: 'soccer', ucl: 'soccer', uel: 'soccer',
  nhl: 'hockey', ahl: 'hockey', qmjhl: 'hockey',
  nba: 'basketball', wnba: 'basketball', cbb: 'basketball',
  nfl: 'football', cfb: 'football',
  mlb: 'baseball'
};

// Generic sport-marker keywords. Used as a fallback cross-sport penalty
// when LEAGUE_KEYWORDS doesn't cover a sport (volleyball, lacrosse,
// tennis, softball, etc.). Without this, a search for College Baseball
// scored "Beach Volleyball: USC Trojans vs Cal" at 150 because the
// volleyball channel doesn't contain any LEAGUE_KEYWORDS entry — the
// cross-sport penalty couldn't fire and a false match won.
//
// Keys are the canonical sport (matches LEAGUE_SPORT values + a few we
// don't have leagues for); values are word-boundary keywords that
// indicate this sport is in the channel name.
const SPORT_KEYWORDS = {
  soccer: ['soccer', 'futbol', 'fussball'],
  hockey: ['hockey', 'nhl'],
  // Not "NCAAM"/"NCAAW": providers use them for every men's/women's college
  // sport ("NCAAM Soccer: Georgia State vs Old Dominion").
  basketball: ['basketball', 'nba', 'wnba', 'ncaab', 'cbb'],
  football: ['nfl', 'gridiron', 'ncaaf', 'cfb', 'college football'],
  baseball: ['baseball', 'mlb'],
  volleyball: ['volleyball', 'beach volleyball', 'volley'],
  lacrosse: ['lacrosse'],
  tennis: ['tennis', 'atp', 'wta'],
  softball: ['softball'],
  golf: ['golf', 'pga', 'lpga'],
  mma: ['ufc', 'mma', 'bellator'],
  racing: ['nascar', 'indycar', 'formula 1', 'formula1', 'f1 ', 'motogp'],
  rugby: ['rugby', 'rugby league', 'nrl', 'super rugby'],
  cricket: ['cricket', 'ipl', 't20'],
  'australian-football': ['afl', 'australian football', 'aussie rules'],
  gymnastics: ['gymnastics'],
  wrestling: ['wwe', 'aew', 'wrestling']
};

// The other sport a channel name marks itself as, or null. Markers may run
// straight into a slot number: "NCAAF45", "NBA12".
function otherSportMarked(name, sportType) {
  const target = String(sportType || '').toLowerCase();
  if (!target) return null;
  const scrubbed = scrub(name);
  for (const [sport, keywords] of Object.entries(SPORT_KEYWORDS)) {
    // "Field Hockey" is not a hockey game's rival, and a sport is never
    // rejected for its own words.
    if (sport === target || target.includes(sport) || keywords.some((k) => target.includes(k))) continue;
    for (const kw of keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}(?![a-z])`, 'i').test(scrubbed)) return sport;
    }
  }
  return null;
}

function normalizeLeague(leagueName) {
  if (!leagueName) return null;
  const lower = String(leagueName).toLowerCase();
  if (/\bmls\b|major league soccer/.test(lower)) return 'mls';
  if (/\bahl\b/.test(lower)) return 'ahl';
  if (/\bnhl\b/.test(lower)) return 'nhl';
  if (/\bwnba\b/.test(lower)) return 'wnba';
  if (/\bnba\b/.test(lower)) return 'nba';
  if (/\bnfl\b/.test(lower)) return 'nfl';
  if (/\bmlb\b/.test(lower)) return 'mlb';
  if (/\bepl\b|premier league/.test(lower)) return 'epl';
  if (/la liga|laliga/.test(lower)) return 'laliga';
  if (/serie a/.test(lower)) return 'seriea';
  if (/bundesliga/.test(lower)) return 'bundesliga';
  if (/champions league|\bucl\b/.test(lower)) return 'ucl';
  if (/europa league|\buel\b/.test(lower)) return 'uel';
  if (/ncaa.*football|\bcfb\b|college football/.test(lower)) return 'cfb';
  if (/ncaa.*basketball|\bcbb\b|college basketball/.test(lower)) return 'cbb';
  if (/\bncaa\b/.test(lower)) return 'ncaa';
  return null;
}

/**
 * Same-league bonus / different-sport penalty. Same rationale as the
 * equivalent in channelScoring.js — pushed here so the new matcher
 * is self-contained.
 */
function scoreLeagueContext(scrubbed, sportType, leagueName) {
  const targetLeague = normalizeLeague(leagueName);
  const targetSport = (sportType || '').toLowerCase() ||
    (targetLeague ? LEAGUE_SPORT[targetLeague] : null);

  if (!targetLeague && !targetSport) return 0;

  let score = 0;

  if (targetLeague) {
    for (const kw of LEAGUE_KEYWORDS[targetLeague] || []) {
      if (wordContains(scrubbed, kw)) {
        score += 50;
        break;
      }
    }
  }

  for (const [league, keywords] of Object.entries(LEAGUE_KEYWORDS)) {
    if (league === targetLeague) continue;
    const otherSport = LEAGUE_SPORT[league];
    if (!otherSport || otherSport === targetSport) continue;
    for (const kw of keywords) {
      if (wordContains(scrubbed, kw)) {
        score -= 120;
        return score;
      }
    }
  }

  // Generic sport-marker fallback. LEAGUE_KEYWORDS only covers a
  // handful of leagues — volleyball, lacrosse, tennis, softball etc.
  // are missed and let "Beach Volleyball: USC Trojans" match a search
  // for "USC Trojans" college baseball. Apply the same -120 penalty
  // when ANY other sport's keyword is in the channel name.
  if (targetSport) {
    for (const [sport, keywords] of Object.entries(SPORT_KEYWORDS)) {
      if (sport === targetSport) continue;
      for (const kw of keywords) {
        if (wordContains(scrubbed, kw)) {
          score -= 120;
          return score;
        }
      }
    }
  }

  return score;
}

module.exports = { LEAGUE_KEYWORDS, LEAGUE_SPORT, otherSportMarked, normalizeLeague, scoreLeagueContext };
