/**
 * Sports-event → channel matcher, v2.
 *
 * Inspired by PiratesIRC/Dispatcharr-EPG-Janitor's fuzzy_matcher.py —
 * the only OSS reference implementation that actually handles this
 * problem well. The shape is:
 *
 *   1. Scrub channel text (strip [HD]/[4K]/(Backup)/country prefixes etc.)
 *   2. Build candidate aliases per team from the team_aliases registry
 *   3. Score the scrubbed text against each alias through a stage cascade:
 *        a. exact whole-phrase match        → 150 (per team)
 *        b. whole-word containment          → 100 (per team)
 *        c. token-set/token-sort fuzzy hit  → up to 70 (per team)
 *      First hit per-team wins; we don't double-count.
 *   4. Layer bonuses:
 *        both teams scored              → +200
 *        same-league keyword in text    → +50
 *        different-sport keyword in text → −120
 *   5. Optional EPG program-title pass: score the channel's current
 *      program title through the same stage cascade. If both teams hit
 *      in the program title, add +300 — that's gold-tier evidence the
 *      channel is airing the game right now, even if the channel name
 *      is generic ("MLS 05", "ESPN 2").
 *
 * The old `calculateRelevanceScore` in channelScoring.js is still used
 * by callers that haven't been migrated and as a fallback when no
 * team_aliases row exists. That path is intentionally not removed in
 * this pass — migration is a per-route decision.
 */

const { scrub, wordContains } = require('./teamMatcher/text');
const { LEAGUE_KEYWORDS, LEAGUE_SPORT, normalizeLeague, scoreLeagueContext } = require('./teamMatcher/leagues');
const { parseNameDates, eventChannelMismatch } = require('./teamMatcher/eventChannel');
const { scoreAliases, scoreText } = require('./teamMatcher/scoreText');
const { scoreBroadcaster } = require('./teamMatcher/broadcasters');

/**
 * Primary matcher entry. Combines channel-name scoring with an
 * optional EPG-program-title scoring pass.
 *
 * @param {object}   channel            — {name, currentProgramTitle?}
 * @param {string[]} homeAliases        — aliases from team_aliases
 * @param {string[]} awayAliases        — aliases from team_aliases
 * @param {object}   context            — {sportType, leagueName}
 * @returns {object} { score, details }
 */
function matchChannel(channel, homeAliases, awayAliases, context = {}) {
  const nameResult = scoreText(channel.name, homeAliases, awayAliases, context);

  const { broadcasterBonus, broadcasterMatched } = scoreBroadcaster(channel, homeAliases, awayAliases, context);

  let programResult = null;
  let programBonus = 0;
  let epgConfirmed = false;
  let epgMismatch = false;

  if (channel.currentProgramTitle) {
    programResult = scoreText(channel.currentProgramTitle, homeAliases, awayAliases, context);
    // EPG is much stronger evidence than channel name because it
    // reflects what's airing RIGHT NOW.
    //   Dual-team hit in EPG program        → +300 (gold-tier confirm)
    //   Single-team hit at mascot+ tier     → +100 (still confirming)
    //   EPG exists but NEITHER team hits    → −100 (EPG says different
    //     content, even if channel name suggests it) — this is what
    //     catches "MLS TEAM | LAFC" when LAFC is hosting Seattle tonight
    //     and our user is searching for the Rapids game. We DON'T
    //     penalise channels without EPG data at all (many IPTV
    //     channels lack tvg_id, so name-only has to stand on its own).
    if (programResult.bothTeamsBonus > 0) {
      programBonus += 300;
      epgConfirmed = true;
    } else if (programResult.score >= 100) {
      programBonus += 100;
      epgConfirmed = true;
    } else {
      programBonus -= 100;
      epgMismatch = true;
    }
  }

  // Dead channels advertise their state in the NAME ("(OFFLINE) …") — there
  // is no health column anywhere. They must never win or be probed first, so
  // floor their score below any live candidate.
  const OFFLINE_RE = /\b(offline|off[\s-]?air|no[\s-]?signal)\b/i;
  const offlinePenalty = (channel.name && OFFLINE_RE.test(channel.name)) ? -10000 : 0;

  // A per-event channel named for another date or another opponent is not
  // this game, however well the team words score, so floor it like an
  // offline one. Unless the EPG says this game is on it right now: that is
  // better evidence than a name the provider never updated.
  // "Our team named" means a real team tier, not a bare city: "Tampa Bay
  // Rays vs Yankees" names the city, not the Lightning.
  const ourTeamNamed = Boolean(
    (nameResult.homeTier && nameResult.homeTier !== 'city') ||
    (nameResult.awayTier && nameResult.awayTier !== 'city')
  );
  const eventMismatch = epgConfirmed
    ? null
    : eventChannelMismatch(channel.name, context, nameResult.bothTeamsBonus > 0, ourTeamNamed);
  const eventMismatchPenalty = eventMismatch ? -10000 : 0;

  // Lone team-name hit + a confirmed broadcaster is almost always a
  // geographic / vanity collision: for a national-team game like
  // "Mexico vs South Korea" on Telemundo, "(OFFLINE) TELEMUNDO MEXICO" earns
  // team 150 (the country word "Mexico") + broadcaster 250 = 400 and beats the
  // real feed FS1/FS2 (which carries no team word, so only 250). When ESPN
  // authoritatively named the carrier (eventConfirmed) AND a broadcaster
  // matched AND only ONE of the two teams appears in the name, drop the lone
  // team-name bonus so it can't out-stack the pure broadcaster. Both-team
  // matches and league context are preserved; team bonuses are untouched when
  // no broadcaster matched (so team RSNs still work).
  let nameScore = nameResult.score;
  const oneTeamOnly = Boolean(nameResult.homeMatch) !== Boolean(nameResult.awayMatch);
  const loneTeamSuppressed = context.eventConfirmed && broadcasterBonus > 0 && oneTeamOnly;
  if (loneTeamSuppressed) {
    nameScore = nameResult.leagueBonus; // strip the lone team-name contribution, keep league context
  }

  return {
    score: nameScore + programBonus + broadcasterBonus + offlinePenalty + eventMismatchPenalty,
    details: {
      nameScore,
      offlinePenalty,
      eventMismatch,
      loneTeamSuppressed,
      programBonus,
      broadcasterBonus,
      broadcasterMatched,
      epgConfirmed,
      epgMismatch,
      hasEpgProgram: Boolean(channel.currentProgramTitle),
      homeStage: nameResult.homeStage,
      awayStage: nameResult.awayStage,
      homeTier: nameResult.homeTier,
      awayTier: nameResult.awayTier,
      homeMatch: nameResult.homeMatch,
      awayMatch: nameResult.awayMatch,
      leagueBonus: nameResult.leagueBonus,
      programDetails: programResult
    }
  };
}

module.exports = {
  scrub,
  wordContains,
  scoreAliases,
  scoreLeagueContext,
  scoreText,
  matchChannel,
  parseNameDates,
  eventChannelMismatch,
  normalizeLeague,
  LEAGUE_KEYWORDS,
  LEAGUE_SPORT
};
