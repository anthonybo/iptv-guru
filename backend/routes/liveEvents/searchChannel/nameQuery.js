const { isCallSign, callSignPattern, broadcasterTokenPattern } = require('../../../utils/broadcasterAliases');

/** The SQL pieces and parameters that filter and rank distinct channel names (used by candidateCursor). */
function buildNameQuery({
  userId, mode, espnEventId, excludeChannelNames, blacklistedChannels,
  searchTerms, broadcasterTerms, aliasesArr, rawCodes, termsForCode, eventStart, leagueName, homeTeam, awayTeam
}) {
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

  return {
    channelConditions, nameExclusion, blacklistConditions, brandModeNoiseExclusion,
    offlineExpr, todayExpr, scoreExpr, carrierGroupExpr, baseQueryParams
  };
}

module.exports = { buildNameQuery };
