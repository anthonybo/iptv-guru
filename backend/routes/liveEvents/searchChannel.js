/**
 * POST /api/live-events/search-channel
 * Search IPTV channels by free-form query and return candidates ranked by
 * fuzzy relevance against the query terms.
 */

const express = require('express');
const router = express.Router();
const axios = require('axios');
const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const { execFileAsync, httpAgent, httpsAgent } = require('../../utils/streamAgents');
const { extractSearchTerms, calculateRelevanceScore } = require('../../utils/channelScoring');
const teamMatcher = require('../../utils/teamMatcher');
const teamAliasesService = require('../../services/teamAliasesService');
const { expandBroadcastersList, expandLeagueBroadcastersFallback, expandBroadcaster, hasAlias, isCallSign, callSignPattern, broadcasterTokenPattern } = require('../../utils/broadcasterAliases');
const broadcasterStats = require('../../services/broadcasterMatchStats');
const { findChannelsByEpg } = require('../../utils/epgSearch');
const { getAiringTitles } = require('../../services/epgAiringNowService');
const { lookupSoccerBroadcasters } = require('../../utils/liveSoccerTvEnricher');
const aiChannelMatcher = require('../../services/ai/aiChannelMatcher');
const { slotsFor } = require('../../services/vodSlots');

/**
 * POST /api/live-events/search-channel
 * Search for a channel by name and return a working stream
 * Avoids sources already in use in multiview
 * Uses incremental batching - fetches 50 channels at a time, tests them,
 * and continues fetching more batches until a working stream is found or all exhausted
 */
router.post('/search-channel', async (req, res) => {
  const userId = req.user?.id;

  if (!userId) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const {
    query,
    excludeSourceIds = [],
    excludeChannelIds = [],
    excludeChannelNames = [], // NEW: exclude by name too (e.g. current stream's
                              // channel name) so find-alternative doesn't
                              // just return the same-named channel from a
                              // different source and look like it did nothing.
    minQuality = 0,
    searchOffset = 0,
    espnEventId = null,
    sportType: sportTypeHint = null,
    leagueName: leagueNameHint = null,
    // 'event' (default) — assume the query may be a "Team A at Team B"
    // event title and run the alias-aware matcher.
    // 'brand' — the query is a TV-channel brand name (e.g. "ESPN",
    // "Sky News"). Exclude event-pattern names (X vs Y, PPV, FINAL,
    // date stamps) and rank by name proximity to the brand. Keeps
    // trending/popular-channel picks from landing on stale per-event
    // PPV channels.
    mode = 'event',
    // Optional list of additional brand aliases to include in the SQL
    // filter alongside `query` (e.g. ["MLB.TV","MLBTV","MLB NETWORK"]
    // for a row Test of the MLB.TV broadcaster). Lets one click cover
    // every name variant a user's catalog might use for a single
    // broadcaster family. Brand-mode scoring iterates over the full
    // list, not just the primary `query`. Ignored in 'event' mode.
    aliases: rawAliases = [],
    // Return the ranked candidates instead of testing them — the multi-view
    // "other feeds" drawer lists what Play would work through. Same
    // ranking, exclusions, scoring and AI ordering; nothing is probed.
    listOnly = false,
    listLimit = 40
  } = req.body;

  if (!query || typeof query !== 'string' || query.trim().length < 2) {
    return res.status(400).json({
      success: false,
      error: 'Search query must be at least 2 characters'
    });
  }

  const searchQuery = query.trim();
  const minHeight = parseInt(minQuality) || 0;
  const startOffset = parseInt(searchOffset) || 0;
  const listMax = Math.min(Math.max(parseInt(listLimit, 10) || 40, 1), 100);

  // Stream progress back as NDJSON (same pattern as auto-fill) so the
  // error modal in the player can show "Tested X of Y" in real time
  // instead of a static "Finding alternative..." with no indication
  // anything is actually happening.
  res.setHeader('Content-Type', 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const writeLine = (obj) => {
    if (res.writableEnded || res.destroyed) return false;
    res.write(JSON.stringify(obj) + '\n');
    if (typeof res.flush === 'function') res.flush();
    return true;
  };

  let clientGone = false;
  const abortCtl = new AbortController();
  // Listen on BOTH req and res 'close' — the events fire at slightly
  // different points in the lifecycle and which one wins depends on
  // whether headers have been sent. Express's recommendation is to
  // listen on res because it's reliable post-headers; we listen on
  // both to be safe (also catches `req.aborted` for older Node).
  const onClose = (origin) => {
    if (clientGone) return;
    clientGone = true;
    logger.info(`[Find Alternative] Client disconnected (${origin}) — aborting in-flight ffprobes`);
    if (!abortCtl.signal.aborted) abortCtl.abort();
  };
  req.on('close', () => onClose('req-close'));
  req.on('aborted', () => onClose('req-aborted'));
  res.on('close', () => onClose('res-close'));

  logger.info(`[Find Alternative] Received search request: query="${searchQuery}", offset=${startOffset}, minQuality=${minHeight}p`);

  try {

    // Fetch blacklisted channels
    const blacklistResult = await postgresService.query(
      'SELECT channel_name FROM blacklisted_channels WHERE user_id = $1',
      [userId]
    );
    const blacklistedChannels = blacklistResult.rows.map(row => row.channel_name);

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
    const eventMatch = searchQuery.match(/^(.+?)\s+(?:at|vs\.?|@)\s+(.+?)$/i);
    let searchTerms;
    let homeTeam = null;
    let awayTeam = null;

    // Alias bundles from team_aliases — single lookup per request.
    // These are the TIERED shape ({full, mascot, abbr, short, manual,
    // city}) so the matcher can score mascot-level hits higher than
    // city-level hits (which otherwise false-positive against shows
    // like "EL CHAPULIN COLORADO" matching Colorado Rapids via the
    // "Colorado" city alias).
    let homeAliases = null;
    let awayAliases = null;

    if (eventMatch) {
      awayTeam = eventMatch[1].trim();
      homeTeam = eventMatch[2].trim();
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

    // Combine team-name terms with broadcaster aliases so the SQL filter
    // pulls both signals into the candidate pool. The relevance scorer
    // (which knows about broadcasters via the channel_name match plus
    // EPG confirmation) sorts the right one to the top.
    //
    // Dedupe (case-insensitive) so an alias that's also in
    // broadcasterTerms doesn't fire two parameter slots for the same
    // ILIKE pattern.
    const seenLower = new Set();
    const allSearchTerms = [];
    for (const term of [...searchTerms, ...broadcasterTerms, ...aliasesArr]) {
      const key = String(term).toUpperCase();
      if (!key || seenLower.has(key)) continue;
      seenLower.add(key);
      allSearchTerms.push(term);
    }
    // Call signs (KONG, KCOP) match case-sensitively as a whole token, like
    // the scorer does; ILIKE '%KONG%' filled batches with "King Kong" and
    // "Hong Kong" names. Everything else stays a case-insensitive substring.
    // Broadcaster codes and aliases match as whole tokens, like the scorer;
    // team words stay substrings.
    const broadcasterTermSet = new Set([...broadcasterTerms, ...aliasesArr].map((t) => String(t).toUpperCase()));
    const termMatch = (term) => {
      if (isCallSign(term)) return { op: '~', param: callSignPattern(term) };
      if (broadcasterTermSet.has(String(term).toUpperCase())) return { op: '~*', param: broadcasterTokenPattern(term) };
      return { op: 'ILIKE', param: `%${term}%` };
    };
    const channelConditions = allSearchTerms
      .map((term, i) => `c.name ${termMatch(term).op} $${i + 2}`)
      .join(' OR ');
    const searchParams = allSearchTerms.map((term) => termMatch(term).param);
    let baseQueryParams = [userId, ...searchParams];

    // Source and channel-id exclusions are per account, so they apply when
    // names are expanded to rows (expandNames, below). Every other filter and
    // sort key in this block depends only on the name, and runs against the
    // distinct-name table.
    let nameExclusion = '';

    // Additional name-based exclusion. The caller passes the CURRENT
    // channel's name so find-alternative doesn't just return the same
    // "MLS TEAM | LAFC" from a different source and look like it did
    // nothing. The match is case-insensitive to catch variants like
    // "mls team | lafc" vs "MLS TEAM | LAFC".
    if (excludeChannelNames.length > 0) {
      const nameStartIdx = baseQueryParams.length + 1;
      const namePlaceholders = excludeChannelNames
        .map((_, i) => `LOWER(c.name) != LOWER($${nameStartIdx + i})`)
        .join(' AND ');
      nameExclusion += ` AND (${namePlaceholders})`;
      baseQueryParams.push(...excludeChannelNames);
    }

    // Build blacklist conditions
    let blacklistConditions = '1=1';
    if (blacklistedChannels.length > 0) {
      const startParamIndex = baseQueryParams.length + 1;
      const blacklistPlaceholders = blacklistedChannels.map((name, i) => {
        return `c.name != $${startParamIndex + i}`;
      });
      baseQueryParams.push(...blacklistedChannels);
      blacklistConditions = blacklistPlaceholders.join(' AND ');
    }

    // ── Layer 1: SQL pre-filter for brand-mode (Tuliprox-style) ──
    //
    // Aggregator IPTV catalogs include thousands of per-event PPV
    // channels named with conventions like:
    //
    //   "  S004 | 05/05 ARSENAL VS ATLÉTICO MADRID = ESPN SUR"
    //   " :ESPN+  285"
    //   " :Nbc Sports  06"
    //
    // For a brand-mode search ("ESPN", "Sportsnet", "MLB.TV"), these
    // are pure noise — the user wants the linear feed, not a per-game
    // stream. They're rejected by JS scoring downstream, but they fill
    // the candidate pool first (1.13M-row catalog, leading-whitespace +
    // colon names sort to the top). We've measured "Brand-mode filtered
    // 200 → 0" across all 10 batches before reaching real candidates.
    //
    // Drop them at the SQL layer for brand mode ONLY. Event mode
    // (ticker click, find-alternative) keeps these channels in scope
    // because a "S### | DATE TEAMS = ESPN SUR" channel may actually
    // be the live broadcast of the matching ticker event today.
    //
    // Patterns excluded:
    //   ^[[:space:]]*[:|]                         — leading colon/pipe (PPV bucket)
    //   ^[[:space:]]*[Ss][0-9]+[[:space:]]*\\|    — "S### | …" aggregator channels
    //   [0-9]{1,2}/[0-9]{1,2}                     — date stamps (05/05)
    //   \\yvs\\y                                  — "vs" matchup separator
    //
    // Postgres regex flavour: \\y is the word-boundary anchor (~\\b
    // in PCRE). Wrapped !~* (case-insensitive negative regex match).
    // The trgm GIN index drives the upstream ILIKE filter, so this
    // regex runs only on the matched subset — typically a few thousand
    // rows even on the 1.13M-row table.
    let brandModeNoiseExclusion = '';
    if (mode === 'brand') {
      // PPV / per-event noise patterns. The earlier version of this
      // regex also rejected anything starting with leading-`:`/`|`,
      // which collapsed the legitimate SEC+/ESPN+/Sportsnet+ NUMBERED
      // OVERFLOW slots (' :SEC+  10', ' :ESPN+  285',
      // ' :Sportsnet+  14') along with the real PPV junk. Those
      // numbered slots are the actual live channels for "+ network"
      // overflow games — the brand-mode SECN+ search produced 0 rows
      // in the 2026-05-08 22:09 log entirely because of this filter.
      //
      // The remaining three alternations still catch real PPV cleanly:
      //   S### |            — aggregator format ("S004 | 05/05 ...")
      //   MM/DD             — date-stamped per-event channels
      //   \yvs\y            — "X vs Y" matchup separator
      // PPV channels almost always carry one of those — a bare
      // ' :ESPN+  285' that survives is the harmless overflow slot we
      // wanted to keep.
      brandModeNoiseExclusion = `AND c.name !~* '^[[:space:]]*[Ss][0-9]+[[:space:]]*\\||[0-9]{1,2}/[0-9]{1,2}|\\yvs\\y'`;
    }

    // SQL-side coarse priority sort. The JS scorer below is the final
    // word on relevance, but without _some_ priority in the SQL, the
    // batch-paginated candidate pool is just `ORDER BY c.name` —
    // alphabetical — and ":ESPN+ N" / "  S013 | ..." event channels
    // (leading punctuation/whitespace) fill the first 2000 rows
    // before "Sportsnet 360" or "TSN" ever surfaces. The result: the
    // user clicks an NHL ticker game, we test 2000 PPV/event channels
    // for a hockey game they don't carry, find nothing, and exit.
    //
    // Use plain ILIKE (not LOWER(c.name) LIKE LOWER(...)) so the
    // pg_trgm GIN index on c.name from migration 023 actually helps.
    // The previous LOWER-wrapped CASE was function-based on both
    // sides and forced sequential evaluation across the whole row set.
    //
    // Tier values are intentionally coarse — JS does the fine sort.
    //   +30  full home team name in channel
    //   +30  full away team name in channel
    //   +20  any specific broadcaster alias in channel
    // Sum desc, tie-break by name.
    const escapeLike = (s) => String(s).replace(/[\\%_]/g, '\\$&');
    const orderTerms = [];
    const orderParams = [];
    // Dead channels advertise "(OFFLINE)" in the name (there is no health
    // column), so demote them to the LAST batches — otherwise FS1/FS2 sit
    // behind hundreds of offline affiliates and never get probed in time.
    // Leading ASC sort key: 0 (live) before 1 (offline).
    orderParams.push('%OFFLINE%');
    const offlineExpr = `(CASE WHEN c.name ILIKE $${baseQueryParams.length + orderParams.length} THEN 1 ELSE 0 END)`;
    // Names dated for the game's day go first. Per-game slots keep their old
    // names for days ("… Old Dominion (2026-09-13)"), and those score as
    // well as today's on team words, so without this the batch budget is
    // spent on yesterday's games before today's slot is reached.
    let todayExpr = '0';
    if (eventStart) {
      const d = new Date(eventStart);
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric' })
        .formatToParts(d).map((p) => [p.type, p.value]));
      const mm = String(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'numeric' }).format(d));
      const pad = (v) => String(v).padStart(2, '0');
      const patterns = [
        `%${parts.month} ${parts.day}%`, `%${parts.day} ${parts.month}%`,
        `%${mm}/${parts.day}%`, `%${parts.year}-${pad(mm)}-${pad(parts.day)}%`
      ];
      const ors = patterns.map((pat) => { orderParams.push(pat); return `c.name ILIKE $${baseQueryParams.length + orderParams.length}`; });
      todayExpr = `(CASE WHEN ${ors.join(' OR ')} THEN 1 ELSE 0 END)`;
    }
    if (homeTeam) {
      orderParams.push(`%${escapeLike(homeTeam)}%`);
      orderTerms.push(`(CASE WHEN c.name ILIKE $${baseQueryParams.length + orderParams.length} THEN 30 ELSE 0 END)`);
    }
    if (awayTeam) {
      orderParams.push(`%${escapeLike(awayTeam)}%`);
      orderTerms.push(`(CASE WHEN c.name ILIKE $${baseQueryParams.length + orderParams.length} THEN 30 ELSE 0 END)`);
    }
    // One CASE per broadcaster alias so each contributes independently
    // (a channel like "Sportsnet 360 HD" can satisfy both SPORTSNET and
    // SN360 and pile up the score). When ESPN authoritatively named the
    // carrier (eventConfirmed), the broadcaster IS the live feed — weight it
    // ABOVE a lone team-name hit (40 > 30) so FS1/FS2 are FETCHED in the first
    // batch rather than behind ~600 country-name ("Mexico") news/affiliate
    // channels. Free-form / non-confirmed searches keep the gentler 20.
    const bcastWeight = espnEventId ? 40 : 20;
    // Which ESPN carrier each alias belongs to, so equal-scoring names can
    // be taken in turn from each carrier (see fetchNamePage). Without it a
    // carrier with hundreds of numbered slots buries the rest: for Wild @
    // Oilers 5,372 ESPN+ slot names (" :ESPN+  100" …) sorted ahead of the 30
    // Sportsnet West channels, and the 2,000-row budget ran out before one
    // Sportsnet channel was tried.
    const carrierGroupWhens = [];
    broadcasterTerms.forEach((term, termIndex) => {
      if (!term || String(term).length < 3) return;
      const { op: matchOp, param } = termMatch(term);
      orderParams.push(param);
      const paramRef = `$${baseQueryParams.length + orderParams.length}`;
      orderTerms.push(`(CASE WHEN c.name ${matchOp} ${paramRef} THEN ${bcastWeight} ELSE 0 END)`);
      const upper = String(term).toUpperCase();
      const codeIndex = rawCodes.findIndex((code) =>
        (termsForCode[code] || []).some((t) => String(t).toUpperCase() === upper));
      carrierGroupWhens.push(`WHEN c.name ${matchOp} ${paramRef} THEN ${codeIndex >= 0 ? codeIndex + 1 : 1000 + termIndex}`);
    });
    // Within one carrier, ties sorted by name, so "NL - ESPN", "ESPN PPV" and
    // "(13:30) - Torino vs Roma - ESPN 2" filled the budget before "USA: NHL
    // 02 - ESPN" for Lightning @ Golden Knights. Nudge the order (it only
    // decides what gets tested first; the scorer still decides what passes):
    //   +25 the league named as a word ("NHL")
    //   -30 a timed listing of a slot: "(13:30) - …"
    //   -20 a named matchup — our own team names (+30 each) outweigh it
    //   -20 a foreign country prefix ("NL -", "GR -") for a North American league
    const addOrderTerm = (op, pattern, points) => {
      orderParams.push(pattern);
      orderTerms.push(`(CASE WHEN c.name ${op} $${baseQueryParams.length + orderParams.length} THEN ${points} ELSE 0 END)`);
    };
    const leagueWord = (String(leagueName || '').match(/^(NHL|NBA|MLB|NFL|WNBA|MLS|NCAA)\b/i) || [])[1];
    if (homeTeam || awayTeam) {
      if (leagueWord) addOrderTerm('~*', `\\m${leagueWord}\\M`, 25);
      addOrderTerm('~', '^\\s*\\(\\d{1,2}:\\d{2}\\)', -30);
      addOrderTerm('~*', '\\s(vs\\.?|v)\\s|\\s@\\s', -20);
      // League prefixes ("NHL:", "NBA |", "PPV:") look like country codes; keep them out.
      if (leagueWord) addOrderTerm('~', '^[^A-Za-z0-9]*(?!(US|USA|CA|CAN|EN|ENG|NHL|NBA|MLB|NFL|MLS|PPV)\\s*[|:-])[A-Z]{2,3}\\s*[|:-]', -20);
    }
    const scoreExpr = orderTerms.length > 0 ? `(${orderTerms.join(' + ')})` : '0';
    const carrierGroupExpr = carrierGroupWhens.length > 0 ? `(CASE ${carrierGroupWhens.join(' ')} ELSE 0 END)` : '0';
    baseQueryParams.push(...orderParams);

    // Working copies on accounts with a free connection first, then rank order.
    const byRoom = (a, b) => (a.full ? 1 : 0) - (b.full ? 1 : 0) || a.index - b.index;

    // Helper function to test a single channel
    const testSingleChannel = async (channel, index) => {
      try {
        // Accounts whose connections are all in use (2026-11-28): other people on a shared
        // account can starve another stream (USA Reelz on two accounts at 2/2 lagged and was
        // refreshed 30 times). Not skipped, since a full account can still play well (661 at
        // 2/2 did), but a working copy on an account with room is preferred (byRoom).
        const slot = (await slotsFor(userId, [channel.source_id]))[channel.source_id];
        const full = slot?.state === 'full';
        let testUrl = channel.url;

        // Build proper URL for XTREAM sources
        if (channel.source_type === 'xtream' && channel.source_url && channel.source_username && channel.source_password) {
          const baseUrl = channel.source_url.replace(/\/$/, '');
          const streamId = channel.url.split('/').pop();
          testUrl = `${baseUrl}/live/${channel.source_username}/${channel.source_password}/${streamId}`;
        }

        // Handle Stalker portals
        if (channel.source_type === 'stalker' && testUrl.includes('portal.php') && testUrl.includes('action=create_link')) {
          try {
            const createLinkResponse = await axios.get(testUrl, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3',
                'X-User-Agent': 'Model: MAG250; Link: WiFi',
                'Cookie': `mac=${channel.source_mac || '00:1A:79:00:00:00'}; stb_lang=en; timezone=America/New_York`
              },
              timeout: 5000,
              httpAgent,
              httpsAgent,
              // Wired to the cancel signal so an in-flight Stalker
              // create_link doesn't keep the request handler busy
              // after the modal Cancel.
              signal: abortCtl.signal
            });

            const linkData = createLinkResponse.data;
            if (linkData?.js?.cmd) {
              const freshCmd = linkData.js.cmd;
              const match = freshCmd.match(/ffmpeg\s+(.+)/);
              if (match && match[1]) {
                let freshUrl = match[1];

                const originalCmdMatch = testUrl.match(/cmd=([^&]+)/);
                if (originalCmdMatch) {
                  const originalCmd = decodeURIComponent(originalCmdMatch[1]);
                  const originalStreamMatch = originalCmd.match(/stream=([^&]+)/);
                  if (originalStreamMatch && (freshUrl.includes('stream=&') || freshUrl.match(/stream=(?:&|$)/))) {
                    freshUrl = freshUrl.replace(/stream=(&|$)/, `stream=${originalStreamMatch[1]}$1`);
                  }
                }

                testUrl = freshUrl;
              }
            }
          } catch (stalkerError) {
            return { success: false, reason: `Stalker refresh failed: ${stalkerError.message}`, index };
          }
        }

        // Validate with ffprobe — SUSTAINED-delivery probe.
        // The old args (`-read_intervals %+#1` + header-only -show_streams)
        // returned the instant ffprobe demuxed the FIRST packet, so a
        // provider that serves one chunk then stalls (the exact
        // proxpanel.cc "first chunk received → Operation timed out" pattern
        // in the logs) passed as "working" and got handed to the player,
        // which then froze. We now force reading ~4s of real packets
        // (-show_packets + -read_intervals '%+4'); a mid-stream stall trips
        // -rw_timeout (5s socket-idle) → ffprobe exits non-zero → the catch
        // below marks it failed instead of returning a dead stream.
        const ffprobeArgs = [
          '-v', 'error',
          '-print_format', 'json',
          '-show_streams',
          '-show_packets',
          '-read_intervals', '%+4',
          '-rw_timeout', '5000000'
        ];

        if (channel.source_type === 'stalker') {
          ffprobeArgs.push('-headers', `Cookie: mac=${channel.source_mac}; stb_lang=en\r\nUser-Agent: Mozilla/5.0 (QtEmbedded; U; Linux; C)`);
        }

        ffprobeArgs.push(testUrl);

        const { stdout } = await execFileAsync('ffprobe', ffprobeArgs, {
          timeout: 12000, // headroom for the ~4s sustained read + connect (was 5000)
          maxBuffer: 1024 * 1024,
          // Cancel-from-modal: abortCtl is wired to req 'close' above.
          // When triggered, Node sends SIGTERM to the ffprobe child and
          // execFileAsync rejects with AbortError — way faster than
          // waiting for the 5s timeout to expire. The catch below
          // turns the AbortError into a non-success result and the
          // outer Promise.all unblocks immediately.
          signal: abortCtl.signal
        });

        const probeData = JSON.parse(stdout);
        const videoStream = probeData.streams && probeData.streams.find(s => s.codec_type === 'video');
        const hasAudio = probeData.streams && probeData.streams.some(s => s.codec_type === 'audio');
        // Sustained-delivery floor: count video packets actually demuxed in
        // the ~4s window. A healthy live stream yields 60-200+; a stream
        // that connected but then stalled yields a handful (or trips
        // -rw_timeout above and never reaches here). Require a floor so
        // "first chunk then dead" no longer counts as working.
        const MIN_VIDEO_PACKETS = 15;
        const videoPackets = Array.isArray(probeData.packets)
          ? probeData.packets.filter(p => p.codec_type === 'video').length
          : 0;

        if (videoStream && videoPackets >= MIN_VIDEO_PACKETS) {
          const streamHeight = videoStream.height || 0;
          return { success: true, height: streamHeight, hasAudio, channel, index, full };
        }
        if (videoStream) {
          return { success: false, reason: `Stream stalled — only ${videoPackets} video packets in 4s`, index };
        }

        return { success: false, reason: hasAudio ? 'Audio-only stream (no video)' : 'No video stream', index };
      } catch (error) {
        return { success: false, reason: error.message.split('\n')[0], index };
      }
    };

    // Incremental batch processing. The SQL ranks names by team / carrier
    // score with carriers taking turns, so the first batch already holds the
    // strongest candidates; the JS scorer and AI picker refine within it.
    //
    // Batches are DISTINCT streams now (copies of a channel on one server are
    // dropped before batching), so the budget counts real probes. The old
    // 10 × 200 rows was mostly duplicates: ~13 distinct per batch, 134 probes
    // in the Wild @ Oilers search. 10 × 200 distinct would be ~2,000 probes,
    // about 30 minutes at ~1s each. 5 × 40 = 200 probes keeps more coverage
    // than before and bounds the worst case to a few minutes.
    const BATCH_SIZE = 40;
    const PARALLEL_TESTS = 5;
    const MAX_BATCHES = 5;
    let currentDbOffset = startOffset;
    let totalChannelsTested = 0;
    let totalChannelsMatched = 0;
    let lowQualitySkipped = 0;
    // Run the AI channel picker at most once per search (on the first batch
    // with real candidates — the SQL coarse-sort surfaces the contenders
    // there). Bounds LLM usage to ≤1 call/search and keeps us well within
    // free-tier rate limits.
    let aiPickerRan = false;
    // Track EPG coverage so we can tell the user something actionable
    // when the search fails: if at least 3 candidates had EPG data and
    // NONE of them had the search teams in their current program, the
    // game probably isn't airing anywhere right now — distinct from
    // "we tried and the streams were dead".
    let totalEpgAvailable = 0;
    let totalEpgConfirmed = 0;

    // listOnly: candidates collected in rank order instead of probed.
    const listed = [];
    const toListed = (c) => ({
      id: c.id,
      name: c.name,
      logo: c.logo,
      url: c.url,
      sourceId: c.source_id,
      sourceName: c.source_name,
      sourceType: c.source_type,
      sourceUrl: c.source_url,
      sourceUsername: c.source_username,
      sourcePassword: c.source_password,
      sourceMac: c.source_mac,
      category: c.category,
      epgChannelId: c.epg_channel_id || null,
      epgProgram: c._epgProgram || null,
      epgConfirmed: Boolean(c._epgConfirmed || c._matchDetails?.epgConfirmed),
      broadcaster: c._matchDetails?.broadcasterMatched || null,
      relevanceScore: c.relevanceScore ?? null
    });

    // ─── EPG-first pre-pass ──────────────────────────────────────────
    // Channels whose CURRENT EPG program contains both team names are
    // the strongest possible signal — the broadcaster is literally
    // airing this game right now. Test them BEFORE the broader name-
    // and broadcaster-based candidate pool so we get to a working
    // stream faster. Only runs when we have alias bundles for both
    // teams (i.e. event-format query, not free-form text search).
    // Budget first, so the UI can show "batch 3 of 10" and a time bound
    // instead of an open-ended spinner.
    writeLine({
      type: 'progress',
      phase: 'start',
      query: searchQuery,
      maxBatches: MAX_BATCHES,
      batchSize: BATCH_SIZE,
      epgFirst: Boolean(homeAliases && awayAliases)
    });

    if (homeAliases && awayAliases && !clientGone) {
      writeLine({
        type: 'progress',
        phase: 'querying',
        query: searchQuery,
        batch: 0,
        tested: 0,
        matched: 0,
        note: 'epg-first'
      });

      // Hard wall-clock cap, kept as a safety net. The pre-pass used to plan
      // an epg_programs x iptv_channels join (207 x 183 partitions): 30.2s on
      // a fresh pool connection, and a Wild @ Oilers click waited 50s. It now
      // reads the small epg_airing_now copy (migration 057); the query's own
      // statement_timeout does not cover planning, so the cap stays.
      const EPG_FIRST_BUDGET_MS = 8000;
      const epgStartedAt = Date.now();
      let epgTimer;
      const epgResult = await Promise.race([
        findChannelsByEpg({
          homeAliases,
          awayAliases,
          userId,
          sessionId: req.params?.sessionId, // best-effort; the route doesn't consume it but resolveChannel may have
          excludeSourceIds,
          excludeChannelIds,
          limit: 30
        }),
        new Promise((resolve) => { epgTimer = setTimeout(() => resolve(null), EPG_FIRST_BUDGET_MS); })
      ]).finally(() => clearTimeout(epgTimer));
      if (epgResult === null) {
        logger.info(`[EPG-first] skipped after ${Date.now() - epgStartedAt}ms (budget ${EPG_FIRST_BUDGET_MS}ms)`);
      }
      const epgHits = epgResult || [];

      // Dedupe by (name, host) — same as the main loop does.
      const hostOf = (url) => {
        if (!url) return '';
        try { return new URL(url).host.toLowerCase(); }
        catch { return ''; }
      };
      const seenKeys = new Set();
      const epgCandidates = [];
      for (const hit of epgHits) {
        const c = hit.channel;
        const key = `${(c.name || '').toLowerCase().trim()}::${hostOf(c.source_url || c.url)}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        // Tag the candidate so we can prefer EPG-confirmed in the test
        // results sort below.
        epgCandidates.push({ ...c, _epgProgram: hit.epgTitle, _epgConfirmed: true });
      }

      if (epgCandidates.length > 0 && listOnly) {
        for (const c of epgCandidates) listed.push(toListed(c));
      } else if (epgCandidates.length > 0) {
        logger.info(`[Find Alternative] EPG pre-pass: testing ${epgCandidates.length} EPG-confirmed channels first`);
        writeLine({
          type: 'progress',
          phase: 'fetched',
          query: searchQuery,
          matched: epgCandidates.length,
          tested: 0,
          batch: 0,
          note: 'epg-first'
        });

        // Test EPG candidates in parallel chunks, same as the main loop.
        for (let i = 0; i < epgCandidates.length; i += PARALLEL_TESTS) {
          if (clientGone) break;
          const chunk = epgCandidates.slice(i, i + PARALLEL_TESTS);
          // Name the streams before probing them (each probe reads ~4s of
          // video), so the UI shows what is being tried, not what just was.
          writeLine({
            type: 'progress',
            phase: 'probing',
            note: 'epg-first',
            names: chunk.map((c) => c.name),
            position: i,
            total: epgCandidates.length,
            tested: totalChannelsTested
          });
          const results = await Promise.all(chunk.map((channel, chunkIndex) => {
            const globalIndex = i + chunkIndex;
            logger.debug(`Testing EPG-confirmed: ${channel.name} (currently airing "${channel._epgProgram?.substring(0, 80)}")`);
            return testSingleChannel(channel, globalIndex);
          }));

          totalChannelsTested += chunk.length;
          totalChannelsMatched += chunk.length;
          totalEpgAvailable += chunk.length;
          totalEpgConfirmed += chunk.length;

          writeLine({
            type: 'progress',
            phase: 'tested',
            query: searchQuery,
            tested: totalChannelsTested,
            matched: totalChannelsMatched,
            lastCandidate: chunk[chunk.length - 1]?.name || null,
            note: 'epg-first'
          });

          const successfulResults = results.filter(r => r.success).sort(byRoom);
          for (const result of successfulResults) {
            const channel = result.channel;
            const streamHeight = result.height;

            if (minHeight > 0 && streamHeight < minHeight) {
              lowQualitySkipped++;
              continue;
            }

            logger.info(`✓ Found EPG-confirmed channel: ${channel.name} (${streamHeight}p) airing "${channel._epgProgram?.substring(0, 60)}"`);
            writeLine({
              type: 'done',
              success: true,
              tested: totalChannelsTested,
              matched: totalChannelsMatched,
              channel: {
                id: channel.id,
                name: channel.name,
                logo: channel.logo,
                url: channel.url,
                sourceId: channel.source_id,
                sourceName: channel.source_name,
                sourceType: channel.source_type,
                sourceUrl: channel.source_url,
                sourceUsername: channel.source_username,
                sourcePassword: channel.source_password,
                sourceMac: channel.source_mac,
                category: channel.category,
                quality: streamHeight,
                searchQuery,
                searchOffset: 0,
                epgConfirmed: true,
                epgProgram: channel._epgProgram
              }
            });
            // EPG-first wins → no broadcaster term earned the match,
            // so log as match_via_other (search succeeded, but not via
            // any broadcaster code). Helps spot codes whose channels
            // are *only* findable via EPG.
            recordOutcome({ matchedTerm: null });
            return res.end();
          }
        }
        logger.info(`[Find Alternative] EPG pre-pass: tested ${epgCandidates.length}, none working — falling through to name/broadcaster search`);
      }
    }

    // ─── Candidate cursor ────────────────────────────────────────────
    // Rank DISTINCT names (iptv_channel_names, migration 056) with the
    // filters and sort the old single query used, then expand only the names
    // the loop actually reaches into their per-account rows. The old query
    // ran over iptv_channels_search directly, every per-account copy of every
    // name, so a matchup with common words ("Penn", "Lions") seq-scanned the
    // 819MB heap and sorted every match before LIMIT, past the 30s timeout
    // once the table reached 2.9M rows. Measured on that query: 154,414
    // pages touched before, 2,293 after, identical 200 rows. Work here grows with matching distinct names
    // and with the rows handed to the loop, not with how many accounts
    // duplicate the catalog.
    //
    // Order: (offline, score, carriers in turn, name), with a stable
    // (source_id, channel_id) inside one name. The loop consumes exactly BATCH_SIZE positions per batch, so
    // sequential takeRows() reproduces its LIMIT/OFFSET paging, including a
    // caller-supplied searchOffset.
    const NAME_PAGE = 500;
    const EXPAND_CHUNK = 100;
    let namesOffset = 0;
    let namesDone = false;
    const pendingNames = [];
    const rowBuffer = [];
    // Copies of one channel on one server are the same stream. They used to
    // fill the 200-row batches and be collapsed afterwards: Wild @ Oilers
    // tested 134 streams out of a 2,000-row budget. Drop them here, across
    // the whole search, so every batch position is a distinct stream.
    const seenStreamKeys = new Set();
    const streamKey = (r) => {
      let host = '';
      try { host = new URL(r.source_url || r.url).host.toLowerCase(); } catch { /* keep '' */ }
      return `${(r.name || '').toLowerCase().trim()}::${host}`;
    };

    const fetchNamePage = async () => {
      // Live before "(OFFLINE)", higher score first, and within one score the
      // carriers take turns (row number per carrier), so every carrier ESPN
      // named gets tried early instead of whichever sorts first by name.
      const { rows } = await postgresService.query(`
        SELECT name FROM (
          SELECT c.name, ${offlineExpr} AS off, ${todayExpr} AS td, ${scoreExpr} AS sc, ${carrierGroupExpr} AS carrier
          FROM iptv_channel_names c
          WHERE c.user_id = $1
            AND (${channelConditions})
            ${nameExclusion}
            ${brandModeNoiseExclusion}
            AND ${blacklistConditions}
        ) n
        ORDER BY off ASC, td DESC, sc DESC,
                 ROW_NUMBER() OVER (PARTITION BY off, td, sc, carrier ORDER BY name), name
        LIMIT ${NAME_PAGE} OFFSET ${namesOffset}
      `, baseQueryParams);
      namesOffset += rows.length;
      if (rows.length < NAME_PAGE) namesDone = true;
      pendingNames.push(...rows.map((r) => r.name));
    };

    const expandNames = async (names) => {
      const params = [userId, names];
      const placeholders = (values) => values.map((v) => { params.push(v); return `$${params.length}`; }).join(', ');
      const sourceExclusion = excludeSourceIds.length > 0
        ? `AND s.id NOT IN (${placeholders(excludeSourceIds)})`
        : '';
      const channelExclusion = excludeChannelIds.length > 0
        ? `AND c.channel_id NOT IN (${placeholders(excludeChannelIds)})`
        : '';
      const { rows } = await postgresService.query(`
        SELECT
          c.channel_id as id,
          c.name,
          c.logo_url as logo,
          c.stream_url as url,
          c.tvg_id as epg_channel_id,
          c.group_title as category,
          s.id as source_id,
          s.name as source_name,
          s.type as source_type,
          s.url as source_url,
          s.username as source_username,
          s.password as source_password,
          s.mac_address as source_mac,
          s.event_refresh_at
        FROM iptv_channels_search c
        JOIN iptv_sources s ON c.source_id = s.id
        WHERE c.user_id = $1
          AND s.user_id = $1
          AND c.name = ANY($2::text[])
          AND octet_length(c.name) <= ${postgresService.CHANNEL_NAME_MAX_BYTES}
          ${sourceExclusion}
          ${channelExclusion}
      `, params);
      const rank = new Map(names.map((n, i) => [n, i]));
      return rows
        .sort((a, b) =>
          (rank.get(a.name) - rank.get(b.name)) ||
          // Among copies of one name, the account whose event listings were
          // refreshed most recently first: its slot is likeliest current.
          ((b.event_refresh_at ? new Date(b.event_refresh_at).getTime() : 0) - (a.event_refresh_at ? new Date(a.event_refresh_at).getTime() : 0)) ||
          (a.source_id - b.source_id) ||
          String(a.id).localeCompare(String(b.id)))
        .filter((r) => {
          const key = streamKey(r);
          if (seenStreamKeys.has(key)) return false;
          seenStreamKeys.add(key);
          return true;
        });
    };

    const takeRows = async (n) => {
      while (rowBuffer.length < n && !clientGone) {
        if (pendingNames.length === 0) {
          if (namesDone) break;
          await fetchNamePage();
          continue;
        }
        rowBuffer.push(...await expandNames(pendingNames.splice(0, EXPAND_CHUNK)));
      }
      return rowBuffer.splice(0, n);
    };

    if (startOffset > 0) await takeRows(startOffset);

    for (let batchNum = 0; batchNum < MAX_BATCHES; batchNum++) {
      if (clientGone) break;

      // Emit "querying" progress *before* the SQL query so the UI has
      // something to show during slow per-batch lookups (multi-ILIKE
      // queries on a large channels table can take several seconds).
      // Without this, users see "Tested N of M — …" frozen for the
      // full query duration and think the app broke.
      writeLine({
        type: 'progress',
        phase: 'querying',
        query: searchQuery,
        batch: batchNum + 1,
        tested: totalChannelsTested,
        matched: totalChannelsMatched
      });

      const channelsResult = { rows: await takeRows(BATCH_SIZE) };

      let channels = channelsResult.rows || [];

      if (channels.length === 0) {
        // No more channels to fetch
        if (batchNum === 0) {
          writeLine({
            type: 'done',
            success: false,
            error: 'No channels found',
            message: `No channels found matching "${searchQuery}"`,
            tested: 0,
            matched: 0,
            broadcastersAttempted: rawCodes
          });
          recordOutcome({ searchFailed: true });
          return res.end();
        }
        break;
      }

      // ─── Brand-mode filter ─────────────────────────────────────────
      // When the caller is searching for a TV-channel brand name (e.g.
      // "ESPN" picked from the trending list), strip out per-event PPV
      // entries (`ESPN+ | NBA: Lakers vs Warriors`), date-stamped
      // archived feeds, and other noise so we land on the linear/24-7
      // channel rather than a stale event channel that's no longer live.
      if (mode === 'brand' && channels.length > 0) {
        // Token-set scoring (Layer 2, Stream-Mapparr-style).
        //
        // Reference algorithm:
        //   github.com/PiratesIRC/Stream-Mapparr — tokenize each name
        //   into a set of words, drop noise tokens, then check the
        //   query's tokens are all present in the channel's tokens.
        //   Naturally handles PPV vs linear ("ESPN" ≠ "ESPN+", "ESPN"
        //   ≠ "ESPN3") because tokens compare as full strings, not
        //   substrings — no fragile word-boundary regex required.
        //
        // Normalisation:
        //   - lowercase
        //   - strip [...] and (...) decorations
        //   - strip quality / region markers (HD, FHD, 4K, 1080p, …)
        //   - split on whitespace + IPTV separators (: | = / \)
        //   - drop tokens shorter than 2 chars (kills "a", "&", etc.)
        const NOISE_TOKEN_RE = /\b(hd|fhd|sd|uhd|4k|8k|1080p?|720p?|480p?|h265|hevc|raw|alt|alternate|alternative|backup)\b/g;
        const tokenize = (s) => {
          const norm = String(s || '')
            .toLowerCase()
            .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
            .replace(NOISE_TOKEN_RE, ' ');
          return new Set(
            norm
              .split(/[\s:|=\\/]+/)
              .map((t) => t.trim())
              .filter((t) => t.length >= 2)
          );
        };

        const queryLower = String(searchQuery).toLowerCase().trim();
        const queryTokens = tokenize(searchQuery);
        // Each alias as its own token-set — a channel is a match if
        // ANY alias's full token-set is a subset of the channel's
        // tokens. Without alias support, we use just the primary
        // query (single token-set).
        const aliasTokenSets = aliasesArr.length > 0
          ? aliasesArr.map((a) => tokenize(a))
          : [];
        // The brand "set" used for explanatory logging only — actual
        // matching uses the per-alias subset check below.
        const brandSetLower = Array.from(new Set(
          [queryLower, ...aliasesArr.map((a) => a.toLowerCase().trim())].filter(Boolean)
        ));
        const beforeBrand = channels.length;
        // Token-subset gate (Stream-Mapparr style). A channel matches
        // when EITHER the primary query's tokens are all present in
        // the channel's tokens, OR (when caller passed `aliases`) any
        // alias's full token-set is a subset of the channel's tokens.
        //
        // Why subset, not regex word-boundary?
        //   - "espn"  ⊂ {usa, espn, hd}            → "USA: ESPN HD" matches
        //   - "espn"  ⊄ {espn+, 285, vs, liverpool} → ":ESPN+ 285…" rejected
        //   - "espn"  ⊄ {espn3}                     → "ESPN3" rejected
        //   - "espn+" ⊂ {espn+, 285}               → ":ESPN+ 285" matches
        //
        // Token equality is full-string, so "ESPN" ≠ "ESPN+" without
        // any need for fragile [^a-z0-9+] regex acrobatics.
        const isSubsetOf = (subset, superset) => {
          for (const t of subset) if (!superset.has(t)) return false;
          return true;
        };
        channels = channels
          .map((c) => {
            const name = String(c.name || '');
            const lower = name.toLowerCase();
            const channelTokens = tokenize(name);
            const matchedPrimary = queryTokens.size > 0 && isSubsetOf(queryTokens, channelTokens);
            const matchedAlias =
              !matchedPrimary &&
              aliasTokenSets.length > 0 &&
              aliasTokenSets.some((set) => set.size > 0 && isSubsetOf(set, channelTokens));
            if (!matchedPrimary && !matchedAlias) return null;
            let score = 100;
            // Tie-breaker bonuses (only apply once a token-subset
            // match has been established):
            //   +50 starts-with primary query — canonical brand wins
            //   +30 short name (≤12)         — linear feeds are short
            //   +15 medium name (≤20)
            //   −30 long name (>40)          — event/region variants
            //    −5 trailing parens/brackets — region badges
            if (lower.startsWith(queryLower)) score += 50;
            if (name.length <= 12) score += 30;
            else if (name.length <= 20) score += 15;
            else if (name.length > 40) score -= 30;
            if (/\(.*\)|\[.*\]/.test(name)) score -= 5;
            return { ...c, _brandScore: score };
          })
          .filter(Boolean)
          .sort((a, b) => b._brandScore - a._brandScore);
        if (beforeBrand !== channels.length) {
          logger.info(`[Batch ${batchNum + 1}] Brand-mode filtered ${beforeBrand} → ${channels.length} (excluded event-pattern names)`);
        }
        if (channels.length === 0) {
          currentDbOffset += BATCH_SIZE;
          continue;
        }
      }

      totalChannelsMatched += channels.length;
      logger.info(`[Batch ${batchNum + 1}] Fetched ${channels.length} channels (offset: ${currentDbOffset})`);

      // Tell the client how many candidates we've seen so far — this is
      // what lets the UI say "Tested X of Y" instead of a static
      // "Finding alternative...".
      writeLine({
        type: 'progress',
        phase: 'fetched',
        query: searchQuery,
        matched: totalChannelsMatched,
        tested: totalChannelsTested,
        batch: batchNum + 1
      });

      // Apply relevance scoring for event searches
      if (homeTeam || awayTeam) {
        // Fetch EPG "what's airing right now" for any candidate with a
        // tvg_id. Done per-batch so each query is bounded by BATCH_SIZE
        // channels. The result is a Map keyed by tvg_id → program title.
        let epgByTvgId = new Map();
        const tvgIds = channels
          .map(c => c.epg_channel_id || c.tvg_id)
          .filter(Boolean);
        if (tvgIds.length > 0) {
          try {
            epgByTvgId = await getAiringTitles(tvgIds);
          } catch (err) {
            logger.warn(`[Find Alternative] EPG lookup failed: ${err.message}`);
          }
        }

        // Score each candidate through the new matcher. Alias-aware,
        // league-context aware, EPG-program aware. Falls back to the
        // old calculateRelevanceScore when no alias bundle was resolved
        // (league unknown / team not in team_aliases) so non-sports
        // and pre-seed leagues still work.
        const useAliasMatcher = Boolean(homeAliases && awayAliases);
        channels = channels.map(channel => {
          if (useAliasMatcher) {
            const programTitle = epgByTvgId.get(channel.epg_channel_id || channel.tvg_id) || null;
            const result = teamMatcher.matchChannel(
              { name: channel.name, currentProgramTitle: programTitle },
              homeAliases,
              awayAliases,
              scoringContext
            );
            if (result.details.hasEpgProgram) totalEpgAvailable++;
            if (result.details.epgConfirmed) totalEpgConfirmed++;
            return {
              ...channel,
              relevanceScore: result.score,
              _matchDetails: result.details,
              _epgProgram: programTitle
            };
          }
          const score = calculateRelevanceScore(channel.name, homeTeam, awayTeam, scoringContext);
          return { ...channel, relevanceScore: score };
        });

        channels.sort((a, b) => b.relevanceScore - a.relevanceScore);

        // Score tiers after the rewrite:
        //   ≥400: both teams named in channel name OR EPG confirms matchup
        //   ≥300: generic channel + EPG dual-team hit (gold-tier evidence)
        //   ≥150: a full team name in channel name — dedicated team channel
        //   ≥100: just a mascot or partial team — still likely that team
        //    50 : city-only or ambiguous — drop
        //   <=0 : cross-sport keyword penalty applied — drop
        const minScore = (homeTeam && awayTeam) ? 100 : 50;
        const beforeFilter = channels.length;
        channels = channels.filter(c => c.relevanceScore >= minScore);

        if (beforeFilter > channels.length) {
          // Log what we dropped at the top of the filtered bucket so we
          // can see whether the threshold is swallowing real matches.
          const droppedSample = channelsResult.rows
            .map(c => {
              const epg = epgByTvgId.get(c.epg_channel_id || c.tvg_id) || null;
              const s = useAliasMatcher
                ? teamMatcher.matchChannel(
                    { name: c.name, currentProgramTitle: epg },
                    homeAliases,
                    awayAliases,
                    scoringContext
                  ).score
                : calculateRelevanceScore(c.name, homeTeam, awayTeam, scoringContext);
              return { name: c.name, score: s };
            })
            .filter(c => c.score < minScore && c.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 3)
            .map(c => `${c.name.substring(0, 40)}:${c.score}`);
          logger.debug(
            `[Batch ${batchNum + 1}] Filtered ${beforeFilter - channels.length} low-relevance channels (minScore: ${minScore})` +
            (droppedSample.length ? ` | top dropped: ${droppedSample.join(' | ')}` : '')
          );
        }

        if (channels.length === 0) {
          logger.info(`[Batch ${batchNum + 1}] All channels filtered by relevance (minScore: ${minScore}), fetching next batch...`);
          currentDbOffset += BATCH_SIZE;
          continue;
        }

        if (batchNum === 0) {
          const topChannels = channels.slice(0, 5).map((c) => {
            const d = c._matchDetails || {};
            const breakdown = [
              d.nameScore ? `name=${d.nameScore}` : null,
              d.broadcasterBonus ? `bcast=${d.broadcasterBonus}(${d.broadcasterMatched || '?'})` : null,
              d.programBonus ? `epg=${d.programBonus}` : null
            ].filter(Boolean).join('+');
            // Use full name (no truncation) so we can actually see why
            // a channel matched when the matched substring is past the
            // 40-char cutoff (e.g. "= ESPN" tail of a long PPV title).
            return `"${c.name}" → ${c.relevanceScore} [${breakdown || 'no-breakdown'}]`;
          });
          logger.info(`Top scoring channels: ${topChannels.join(' | ')}`);
        }
      }

      // Collapse duplicates: the same channel name carried by multiple of
      // the user's accounts on the same upstream host is the same stream
      // with different credentials. Probing all copies in parallel hits
      // one host with N identical ffprobes and burns time on identical
      // failures. Keep the first occurrence per (name, host).
      const hostOf = (url) => {
        if (!url) return '';
        try { return new URL(url).host.toLowerCase(); }
        catch { return ''; }
      };
      const seenKeys = new Set();
      const beforeDedupe = channels.length;
      channels = channels.filter((c) => {
        const key = `${(c.name || '').toLowerCase().trim()}::${hostOf(c.source_url || c.url)}`;
        if (seenKeys.has(key)) return false;
        seenKeys.add(key);
        return true;
      });
      if (beforeDedupe > channels.length) {
        logger.info(`[Batch ${batchNum + 1}] Collapsed ${beforeDedupe - channels.length} duplicate (name,host) channels; ${channels.length} unique remain`);
      }

      // AI channel picker (feature-flagged). Once per search, ask the LLM
      // to re-rank these scored candidates for THIS specific event so the
      // ffprobe test loop below probes genuinely-relevant streams first and
      // confidently-wrong matches (e.g. a "24/7 Anthony Bourdain Parts
      // Unknown" channel for a NASCAR race) are demoted/dropped instead of
      // tested first. Reorder-only by default; a candidate is dropped only
      // when the AI rejects it with high confidence AND accepted another.
      // Any failure returns the list unchanged, so this can't strand a real
      // match — and with the flag off, isEnabled() short-circuits entirely.
      if (!aiPickerRan && channels.length > 1 && aiChannelMatcher.isEnabled()) {
        aiPickerRan = true;
        try {
          channels = await aiChannelMatcher.rerankCandidates({
            channels,
            event: { sportType, leagueName, eventName: searchQuery, homeTeam, awayTeam, espnEventId, broadcasts: rawCodes },
          });
        } catch (err) {
          logger.warn(`[AI Picker] rerank failed, using scoring order: ${err.message}`);
        }
      }

      if (listOnly) {
        const seenListed = new Set(listed.map((c) => `${c.sourceId}::${c.id}`));
        for (const c of channels) {
          const key = `${c.source_id}::${c.id}`;
          if (seenListed.has(key)) continue;
          seenListed.add(key);
          listed.push(toListed(c));
        }
        writeLine({ type: 'progress', phase: 'listed', listed: listed.length, batch: batchNum + 1 });
        if (listed.length >= listMax) break;
        currentDbOffset += BATCH_SIZE;
        if (channelsResult.rows.length < BATCH_SIZE) break;
        continue;
      }

      // Test channels in parallel batches
      for (let i = 0; i < channels.length; i += PARALLEL_TESTS) {
        if (clientGone) break;
        const chunk = channels.slice(i, i + PARALLEL_TESTS);
        writeLine({
          type: 'progress',
          phase: 'probing',
          batch: batchNum + 1,
          names: chunk.map((c) => c.name),
          position: i,
          total: channels.length,
          tested: totalChannelsTested
        });
        const results = await Promise.all(chunk.map((channel, chunkIndex) => {
          const globalIndex = i + chunkIndex;
          logger.debug(`Testing channel: ${channel.name} from source ${channel.source_id} (${channel.source_type})`);
          return testSingleChannel(channel, globalIndex);
        }));

        totalChannelsTested += chunk.length;

        // Per-chunk progress update so the UI can tick up in real time.
        writeLine({
          type: 'progress',
          phase: 'tested',
          query: searchQuery,
          tested: totalChannelsTested,
          matched: totalChannelsMatched,
          lastCandidate: chunk[chunk.length - 1]?.name || null
        });

        // Check results for a working channel
        const successfulResults = results.filter(r => r.success).sort(byRoom);

        for (const result of successfulResults) {
          const channel = result.channel;
          const streamHeight = result.height;

          // Check quality requirement
          if (minHeight > 0 && streamHeight < minHeight) {
            logger.debug(`✗ Channel ${channel.name} quality too low: ${streamHeight}p < ${minHeight}p`);
            lowQualitySkipped++;
            continue;
          }

          logger.info(`✓ Found working channel: ${channel.name} (${streamHeight}p) after testing ${totalChannelsTested} channels`);

          // Calculate next offset for future searches
          const nextSearchOffset = currentDbOffset + i + result.index + 1;

          writeLine({
            type: 'done',
            success: true,
            tested: totalChannelsTested,
            matched: totalChannelsMatched,
            channel: {
              id: channel.id,
              name: channel.name,
              logo: channel.logo,
              url: channel.url,
              sourceId: channel.source_id,
              sourceName: channel.source_name,
              sourceType: channel.source_type,
              sourceUrl: channel.source_url,
              sourceUsername: channel.source_username,
              sourcePassword: channel.source_password,
              sourceMac: channel.source_mac,
              category: channel.category,
              quality: streamHeight,
              searchQuery: searchQuery,
              searchOffset: nextSearchOffset
            }
          });
          // Attribute the match: did the winning channel earn its
          // bonus from one of our broadcaster terms? If so, that
          // broadcaster code gets credit; otherwise (team-name win,
          // EPG win) it's match_via_other for every code.
          recordOutcome({
            matchedTerm: channel._matchDetails?.broadcasterMatched || null
          });
          return res.end();
        }

        // Log failed results
        for (const result of results) {
          if (!result.success) {
            const channel = channels[result.index];
            if (channel) {
              logger.debug(`✗ Channel ${channel.name} failed: ${result.reason}`);
            }
          }
        }
      }

      // Move to next batch
      currentDbOffset += BATCH_SIZE;

      // If we got fewer than BATCH_SIZE, we've exhausted results
      if (channelsResult.rows.length < BATCH_SIZE) {
        break;
      }
    }

    if (listOnly) {
      writeLine({ type: 'done', success: true, listOnly: true, candidates: listed.slice(0, listMax), matched: totalChannelsMatched });
      return res.end();
    }

    // Build informative error message
    let errorMessage;
    if (lowQualitySkipped > 0 && minHeight > 0) {
      errorMessage = `Tested ${totalChannelsTested} channels matching "${searchQuery}" - ${lowQualitySkipped} were working but below ${minHeight}p quality`;
    } else if (totalChannelsTested === 0 && totalChannelsMatched > 0) {
      // We had candidates but none passed the relevance filter. Make that
      // explicit so the user can tell "nothing is live under this name"
      // apart from "everything that matched looked like a false positive".
      errorMessage = `${totalChannelsMatched} channels had "${searchQuery}" in their name, but none looked like a real match for this event`;
    } else if (totalEpgAvailable >= 3 && totalEpgConfirmed === 0) {
      // We tried channels but none of the ones with EPG data were
      // actually airing this game — that's a strong signal the game
      // isn't on TV right now (may have ended, not started, or isn't
      // broadcast in this region). Distinct from "all streams dead".
      errorMessage =
        `This game doesn't appear to be airing right now — ` +
        `checked ${totalEpgAvailable} channels with program data and none are showing "${searchQuery}". ` +
        `Try "Find Different Game" instead.`;
    } else {
      errorMessage = `Tested ${totalChannelsTested} of ${totalChannelsMatched} channels matching "${searchQuery}" but none were working`;
      if (totalEpgAvailable > 0) {
        errorMessage += ` (${totalEpgConfirmed}/${totalEpgAvailable} channels had program data confirming the match)`;
      }
    }

    logger.info(
      `[Find Alternative] Search exhausted: ${errorMessage} ` +
      `(epgAvailable=${totalEpgAvailable}, epgConfirmed=${totalEpgConfirmed})`
    );

    writeLine({
      type: 'done',
      success: false,
      error: 'No working streams found',
      message: errorMessage,
      tested: totalChannelsTested,
      matched: totalChannelsMatched,
      // Surface what ESPN told us was carrying this event so the
      // user (and any future debugging) can see whether the broadcaster
      // metadata even exists vs. it's an alias-coverage gap.
      broadcastersAttempted: rawCodes
    });
    recordOutcome({ searchFailed: true });
    return res.end();

  } catch (error) {
    logger.error('Search channel failed:', error);
    // Headers are already sent — stream the error rather than res.status().
    writeLine({ type: 'error', error: error.message });
    // Don't record stats on uncaught errors — those aren't really
    // alias coverage signal, just code bugs.
    if (!res.writableEnded) res.end();
  }
});

module.exports = router;
