const logger = require('../../../config/logger');
const { findChannelsByEpg } = require('../../../utils/epgSearch');
const { byRoom } = require('./testChannel');
const { toListed } = require('./listed');

// ─── EPG-first pre-pass ──────────────────────────────────────────
// Channels whose CURRENT EPG program contains both team names are
// the strongest possible signal — the broadcaster is literally
// airing this game right now. Test them BEFORE the broader name-
// and broadcaster-based candidate pool so we get to a working
// stream faster. Only runs when we have alias bundles for both
// teams (i.e. event-format query, not free-form text search).
/** Returns true when it found a working one and ended the answer. */
async function searchGuideFirst({
  req, res, writeLine, client, userId, searchQuery, minHeight, listOnly, listed, totals,
  homeAliases, awayAliases, excludeSourceIds, excludeChannelIds, testSingleChannel, recordOutcome, PARALLEL_TESTS
}) {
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
      if (client.gone) break;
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
        tested: totals.tested
      });
      const results = await Promise.all(chunk.map((channel, chunkIndex) => {
        const globalIndex = i + chunkIndex;
        logger.debug(`Testing EPG-confirmed: ${channel.name} (currently airing "${channel._epgProgram?.substring(0, 80)}")`);
        return testSingleChannel(channel, globalIndex);
      }));

      totals.tested += chunk.length;
      totals.matched += chunk.length;
      totals.epgAvailable += chunk.length;
      totals.epgConfirmed += chunk.length;

      writeLine({
        type: 'progress',
        phase: 'tested',
        query: searchQuery,
        tested: totals.tested,
        matched: totals.matched,
        lastCandidate: chunk[chunk.length - 1]?.name || null,
        note: 'epg-first'
      });

      const successfulResults = results.filter(r => r.success).sort(byRoom);
      for (const result of successfulResults) {
        const channel = result.channel;
        const streamHeight = result.height;

        if (minHeight > 0 && streamHeight < minHeight) {
          totals.lowQuality++;
          continue;
        }

        logger.info(`✓ Found EPG-confirmed channel: ${channel.name} (${streamHeight}p) airing "${channel._epgProgram?.substring(0, 60)}"`);
        writeLine({
          type: 'done',
          success: true,
          tested: totals.tested,
          matched: totals.matched,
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
        res.end();
        return true;
      }
    }
    logger.info(`[Find Alternative] EPG pre-pass: tested ${epgCandidates.length}, none working — falling through to name/broadcaster search`);
  }
  return false;
}

module.exports = { searchGuideFirst };
