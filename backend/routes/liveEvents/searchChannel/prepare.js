const logger = require('../../../config/logger');
const postgresService = require('../../../services/postgresService');
const { extractSearchTerms } = require('../../../utils/channelScoring');
const teamAliasesService = require('../../../services/teamAliasesService');
const { expandBroadcastersList, expandLeagueBroadcastersFallback, expandBroadcaster, hasAlias } = require('../../../utils/broadcasterAliases');
const broadcasterStats = require('../../../services/broadcasterMatchStats');
const { lookupSoccerBroadcasters } = require('../../../utils/liveSoccerTvEnricher');
const aiChannelMatcher = require('../../../services/ai/aiChannelMatcher');

/**
 * Works out what is being looked for: the event's sport, league and networks,
 * both teams with their aliases, and the words to search names for.
 */
async function prepareSearch({
  searchQuery, minHeight, espnEventId, sportTypeHint, leagueNameHint, mode, rawAliases, listOnly, excludeSourceIds, excludeChannelIds
}) {
  // Resolve sport/league context for the event. The caller may pass
  // sportType/leagueName hints directly (faster) OR an espnEventId
  // which we look up from live_events. We feed this to the scorer so
  // cross-sport false positives (e.g. "AHL | GRAND RAPIDS GRIFFINS"
  // matching a Colorado Rapids MLS search via the mascot word
  // "Rapids") get pushed below minScore via a league-conflict penalty.
  let sportType = sportTypeHint;
  let leagueName = leagueNameHint;
  let broadcasts = [];
  let eventStart = null;
  if (espnEventId) {
    try {
      const eventLookup = await postgresService.query(
        `SELECT sport_type, league_name, broadcasts, event_start FROM live_events WHERE event_id = $1 LIMIT 1`,
        [espnEventId]
      );
      if (eventLookup.rows.length > 0) {
        sportType = sportType || eventLookup.rows[0].sport_type;
        leagueName = leagueName || eventLookup.rows[0].league_name;
        broadcasts = eventLookup.rows[0].broadcasts || [];
        eventStart = eventLookup.rows[0].event_start || null;
      }
    } catch (err) {
      logger.warn(`[Find Alternative] Event lookup failed for ${espnEventId}: ${err.message}`);
    }
  }
  if (sportType || leagueName) {
    logger.info(`[Find Alternative] Scoring context — sport: ${sportType || 'n/a'}, league: ${leagueName || 'n/a'}`);
  }
  // Broadcaster aliases let us pull in generic-named channels (e.g.
  // ":BTN+ 25") when ESPN says the game is on B1G+. Without these we
  // were missing every conference-network channel in the user's DB.
  let broadcasterTerms = expandBroadcastersList(broadcasts);
  if (broadcasterTerms.length > 0) {
    logger.info(`[Find Alternative] Broadcasters from ESPN: ${broadcasts.join(', ')} → ${broadcasterTerms.length} search terms`);
  }

  // Fallback: ESPN doesn't expose broadcasts for non-North-American
  // leagues (Australian Netball/AFL/NRL, J League, IPL, Brasileirão,
  // Argentine Primera, etc.). For those, pivot off a hand-curated
  // league → broadcaster map (utils/broadcasterAliases.js
  // LEAGUE_BROADCASTER_FALLBACKS). Without this, those games found
  // 1000 cross-sport name collisions ("Mavericks" → NBA, "Firebirds"
  // → AHL hockey) and the matcher correctly rejected all of them —
  // returning "no real match" even when the user had Fox Sports AU,
  // Star Sports, TyC Sports, etc. sitting right there in their lineup.
  if (broadcasterTerms.length === 0 && leagueName) {
    broadcasterTerms = expandLeagueBroadcastersFallback(leagueName);
    if (broadcasterTerms.length > 0) {
      logger.info(`[Find Alternative] Broadcasters from league fallback (${leagueName}): ${broadcasterTerms.length} search terms`);
    }
  }

  // "Away at Home": read here because the soccer lookup below needs the teams too.
  const eventMatch = searchQuery.match(/^(.+?)\s+(?:at|vs\.?|@)\s+(.+?)$/i);
  const awayTeam = eventMatch ? eventMatch[1].trim() : null;
  const homeTeam = eventMatch ? eventMatch[2].trim() : null;

  // Phase 2: still no broadcasters and the event is a soccer match?
  // Try LiveSoccerTV — they scrape region-aware "what TV channel is
  // this match on" data covering ~50 leagues including all the long-
  // tail ones our static map doesn't have great coverage for
  // (Brasileirão, Argentine Primera, J/K League, MLS, Liga MX, etc.).
  // This is a single ~1-2s HTTP scrape gated by an in-memory 1h
  // cache, so the same event clicked twice in an hour is free.
  if (broadcasterTerms.length === 0 && sportType === 'Soccer' && homeTeam && awayTeam) {
    const tvs = await lookupSoccerBroadcasters({
      sportType,
      leagueName,
      homeTeam,
      awayTeam,
      eventStart: new Date().toISOString()
    });
    if (tvs.length > 0) {
      broadcasterTerms = expandBroadcastersList(tvs);
      logger.info(`[Find Alternative] Broadcasters from LiveSoccerTV: ${tvs.join(', ')} → ${broadcasterTerms.length} search terms`);
    }
  }

  // Phase 3: still no broadcasters — ask the AI which networks carry this
  // event. This is the path that handles racing (NASCAR/F1/IndyCar) and
  // niche/international events ESPN omits and our static maps miss; the
  // resolved network names flow through the SAME expandBroadcastersList
  // pipeline as ESPN codes. Feature-flagged + cached per (sport, league),
  // and returns [] on any failure — so flag-off is exactly today's path.
  if (broadcasterTerms.length === 0 && (sportType || leagueName) && aiChannelMatcher.isEnabled()) {
    const aiNames = await aiChannelMatcher.resolveBroadcasters({ sportType, leagueName, eventName: searchQuery });
    if (aiNames.length > 0) {
      broadcasterTerms = expandBroadcastersList(aiNames);
      logger.info(`[Find Alternative] Broadcasters from AI (${leagueName || sportType}): ${aiNames.join(', ')} → ${broadcasterTerms.length} search terms`);
    }
  }
  // `eventConfirmed` is true when the caller passed an espnEventId —
  // i.e. the user clicked a specific game from the ticker, so ESPN
  // told us authoritatively which broadcasters carry it. The team
  // matcher uses this to weight broadcaster matches above
  // team-vanity channels (e.g. "US : NHL VEGAS GOLDEN KNIGHTS")
  // that share a team name but typically run highlights, not the
  // live game.
  const scoringContext = {
    sportType,
    leagueName,
    broadcasterTerms,
    eventConfirmed: Boolean(espnEventId)
  };

  // ── Stats tracking for evidence-based alias coverage ─────────
  // Build a code → aliases map so when a search finishes we can
  // attribute the winning channel's broadcasterMatched value back
  // to the original ESPN code that introduced it. Only the raw
  // ESPN-supplied codes are tracked (not league-fallback or
  // LiveSoccerTV results) — those paths use looser inputs that
  // wouldn't compare cleanly across runs.
  const rawCodes = (broadcasts || []).filter(Boolean);
  const termsForCode = {};
  const aliasCountByCode = {};
  for (const code of rawCodes) {
    const expanded = expandBroadcaster(code) || [];
    termsForCode[code] = expanded;
    // alias_count = number of substrings the dict mapped this code
    // into. Use `hasAlias` (dict membership) rather than comparing
    // expanded vs. input — the dict legitimately holds entries like
    // 'ESPN': ['ESPN'] where the value matches the input, and those
    // should count as aliased not verbatim.
    aliasCountByCode[code] = hasAlias(code) ? expanded.length : 0;
  }
  // Stays mutable through the search so terminal writes know what
  // the winning channel matched on (or null if it failed / EPG-won).
  let recordedOutcome = false;
  const recordOutcome = ({ matchedTerm = null, searchFailed = false } = {}) => {
    // A listing is browsing, not a search outcome: keep it out of the
    // broadcaster match statistics.
    if (recordedOutcome || listOnly) return;
    recordedOutcome = true;
    // Fire-and-forget; don't await — the response is already
    // streaming and we don't want to block writeLine on a stats
    // write. Errors are caught inside the helper.
    broadcasterStats.recordSearch({
      rawCodes,
      sportType,
      leagueName,
      aliasCountByCode,
      matchedTerm,
      termsForCode,
      searchFailed
    });
  };

  // Extract search terms using fuzzy matching logic (handles event names like "Temple Owls at Villanova Wildcats")
  let searchTerms;

  // Alias bundles from team_aliases — single lookup per request.
  // These are the TIERED shape ({full, mascot, abbr, short, manual,
  // city}) so the matcher can score mascot-level hits higher than
  // city-level hits (which otherwise false-positive against shows
  // like "EL CHAPULIN COLORADO" matching Colorado Rapids via the
  // "Colorado" city alias).
  let homeAliases = null;
  let awayAliases = null;

  if (eventMatch) {
    const homeTerms = extractSearchTerms(homeTeam);
    const awayTerms = extractSearchTerms(awayTeam);
    searchTerms = [...new Set([...homeTerms, ...awayTerms])];
    logger.info(`Search channel: Detected event format - home: "${homeTeam}", away: "${awayTeam}", terms: ${searchTerms.join(', ')}`);

    // Resolve aliases for both teams if we know the league.
    if (leagueName) {
      try {
        const [hb, ab] = await Promise.all([
          teamAliasesService.getAliasesForTeam(leagueName, homeTeam),
          teamAliasesService.getAliasesForTeam(leagueName, awayTeam)
        ]);
        // Pass the TIERED bundle through; fall back to a single-
        // element `full` tier when the team isn't in our registry.
        homeAliases = hb
          ? hb.tiered
          : { full: [homeTeam], mascot: [], abbr: [], short: [], manual: [], city: [] };
        awayAliases = ab
          ? ab.tiered
          : { full: [awayTeam], mascot: [], abbr: [], short: [], manual: [], city: [] };
        logger.info(
          `[Find Alternative] Aliases — home: ${hb ? hb.aliases.join(', ') : homeTeam} | away: ${ab ? ab.aliases.join(', ') : awayTeam}`
        );
      } catch (err) {
        logger.warn(`[Find Alternative] Alias lookup failed: ${err.message}`);
        homeAliases = { full: [homeTeam], mascot: [], abbr: [], short: [], manual: [], city: [] };
        awayAliases = { full: [awayTeam], mascot: [], abbr: [], short: [], manual: [], city: [] };
      }
    } else {
      homeAliases = { full: [homeTeam], mascot: [], abbr: [], short: [], manual: [], city: [] };
      awayAliases = { full: [awayTeam], mascot: [], abbr: [], short: [], manual: [], city: [] };
    }

    // Inputs for the matcher's stale / wrong-game event-channel check
    // (teamMatcher.eventChannelMismatch). The game's date in US Eastern
    // and in UTC: US listings use ET, EU listings show the next day for a
    // late game. Other teams' names exclude anything that overlaps one of
    // our own aliases, so a shared word cannot reject the right game.
    if (eventStart) {
      const fmt = (tz) => new Date(eventStart).toLocaleDateString('en-US', { timeZone: tz, month: 'numeric', day: 'numeric' });
      scoringContext.eventDates = [...new Set([fmt('America/New_York'), fmt('UTC')])];
    }
    if (leagueName) {
      try {
        const own = [homeTeam, awayTeam, ...Object.values(homeAliases), ...Object.values(awayAliases)]
          .flat()
          .filter(Boolean)
          .map((t) => String(t).toLowerCase());
        scoringContext.otherTeamNames = (await teamAliasesService.getLeagueTeamNames(leagueName))
          .filter((t) => !own.some((o) => o.includes(t) || t.includes(o)));
      } catch (err) {
        logger.warn(`[Find Alternative] League team list failed: ${err.message}`);
      }
    }
  } else {
    searchTerms = [searchQuery];
    logger.info(`Search channel: Simple search for "${searchQuery}"`);
  }

  logger.info(`Searching for channel: "${searchQuery}" (excludedSources: ${excludeSourceIds.length}, excludedChannels: ${excludeChannelIds.length}, minQuality: ${minHeight}p)`);

  // Caller-supplied alias expansion. Coverage modal's row Test button
  // passes the row's full alias list (e.g. ["MLB.TV","MLBTV","MLB
  // TV","MLB NETWORK","MLB NET"]) so a single click finds any channel
  // from that broadcaster family — even when the user's catalog
  // happens to use a different alias from the one we display first.
  // Sanitised here: only keep non-empty strings ≥3 chars (matches the
  // teamMatcher floor; shorter terms substring-match too aggressively).
  let aliasesArr = Array.isArray(rawAliases)
    ? rawAliases.filter((a) => typeof a === 'string' && a.trim().length >= 3).map((a) => a.trim())
    : [];

  // Brand-mode auto-expansion. When the caller is searching for a
  // broadcaster code and didn't bother passing the full alias bag —
  // which is what the All-Games / Trending broadcaster chips do —
  // expand the query through the alias dictionary ourselves. Without
  // this, clicking "SECN+" runs `name ILIKE '%SECN+%'` against a
  // catalog whose channels are labelled "SEC Network+" / "SEC+" /
  // "ESPN SECN+" and zero rows match in <2ms — the symptom from the
  // 2026-05-08 21:59 SECN+ search log. expandBroadcaster's reverse-
  // lookup turns "SECN+" into the full SEC Network+ alias family
  // (SEC NETWORK+, SEC+, SECN+) so the SQL OR-bag fans out properly.
  // Only fires when the caller hasn't already supplied aliases (so
  // Coverage's explicit row Test still wins) and when no broadcasts
  // came through from an espnEventId lookup (which is the path that
  // already populates broadcasterTerms).
  if (
    mode === 'brand' &&
    aliasesArr.length === 0 &&
    broadcasterTerms.length === 0
  ) {
    const expanded = expandBroadcaster(searchQuery);
    if (expanded.length > 1 || (expanded[0] && expanded[0].toUpperCase() !== searchQuery.toUpperCase())) {
      // The dict actually had a mapping (vs. the verbatim fallback).
      aliasesArr = expanded
        .filter((a) => typeof a === 'string' && a.trim().length >= 3)
        .map((a) => a.trim());
      logger.info(
        `[Find Alternative] Brand-mode auto-expand "${searchQuery}" → ${aliasesArr.length} aliases: ${aliasesArr.join(', ')}`
      );
    }
  }

  return {
    sportType, leagueName, eventStart, broadcasterTerms, scoringContext, rawCodes, termsForCode, recordOutcome,
    searchTerms, homeTeam, awayTeam, homeAliases, awayAliases, aliasesArr
  };
}

module.exports = { prepareSearch };
