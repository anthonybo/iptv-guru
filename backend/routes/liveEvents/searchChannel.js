/**
 * POST /api/live-events/search-channel
 * Search IPTV channels by free-form query and return candidates ranked by
 * fuzzy relevance against the query terms. The steps live in ./searchChannel/.
 */

const express = require('express');
const router = express.Router();
const logger = require('../../config/logger');
const postgresService = require('../../services/postgresService');
const aiChannelMatcher = require('../../services/ai/aiChannelMatcher');
const { openProgress } = require('./searchChannel/progress');
const { prepareSearch } = require('./searchChannel/prepare');
const { buildNameQuery } = require('./searchChannel/nameQuery');
const { createChannelTester } = require('./searchChannel/testChannel');
const { toListed } = require('./searchChannel/listed');
const { searchGuideFirst } = require('./searchChannel/guideFirst');
const { createCandidateCursor } = require('./searchChannel/candidateCursor');
const { keepBrandChannels } = require('./searchChannel/brandFilter');
const { scoreBatch, logTopChannels } = require('./searchChannel/scoreBatch');
const { collapseCopies } = require('./searchChannel/collapseCopies');
const { testBatch } = require('./searchChannel/testBatch');
const { emptyMessage } = require('./searchChannel/emptyMessage');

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

  const { writeLine, client, abortCtl } = openProgress(req, res);

  logger.info(`[Find Alternative] Received search request: query="${searchQuery}", offset=${startOffset}, minQuality=${minHeight}p`);

  try {

    // Fetch blacklisted channels
    const blacklistResult = await postgresService.query(
      'SELECT channel_name FROM blacklisted_channels WHERE user_id = $1',
      [userId]
    );
    const blacklistedChannels = blacklistResult.rows.map(row => row.channel_name);

    const {
      sportType, leagueName, eventStart, broadcasterTerms, scoringContext, rawCodes, termsForCode, recordOutcome,
      searchTerms, homeTeam, awayTeam, homeAliases, awayAliases, aliasesArr
    } = await prepareSearch({
      searchQuery, minHeight, espnEventId, sportTypeHint, leagueNameHint, mode, rawAliases, listOnly, excludeSourceIds, excludeChannelIds
    });

    const nameQuery = buildNameQuery({
      userId, mode, espnEventId, excludeChannelNames, blacklistedChannels,
      searchTerms, broadcasterTerms, aliasesArr, rawCodes, termsForCode, eventStart, leagueName, homeTeam, awayTeam
    });

    const testSingleChannel = createChannelTester({ userId, abortCtl });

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
    // Tested, matched and skipped so far. The guide counts tell the user something
    // actionable when the search fails: if at least 3 candidates had EPG data and
    // NONE of them had the search teams in their current program, the
    // game probably isn't airing anywhere right now — distinct from
    // "we tried and the streams were dead".
    const totals = { tested: 0, matched: 0, lowQuality: 0, epgAvailable: 0, epgConfirmed: 0 };
    // Run the AI channel picker at most once per search (on the first batch
    // with real candidates — the SQL coarse-sort surfaces the contenders
    // there). Bounds LLM usage to ≤1 call/search and keeps us well within
    // free-tier rate limits.
    let aiPickerRan = false;

    // listOnly: candidates collected in rank order instead of probed.
    const listed = [];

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

    if (homeAliases && awayAliases && !client.gone) {
      const found = await searchGuideFirst({
        req, res, writeLine, client, userId, searchQuery, minHeight, listOnly, listed, totals,
        homeAliases, awayAliases, excludeSourceIds, excludeChannelIds, testSingleChannel, recordOutcome, PARALLEL_TESTS
      });
      if (found) return;
    }

    const takeRows = createCandidateCursor({ userId, nameQuery, excludeSourceIds, excludeChannelIds, client });

    if (startOffset > 0) await takeRows(startOffset);

    for (let batchNum = 0; batchNum < MAX_BATCHES; batchNum++) {
      if (client.gone) break;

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
        tested: totals.tested,
        matched: totals.matched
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

      if (mode === 'brand' && channels.length > 0) {
        channels = keepBrandChannels(channels, { searchQuery, aliasesArr, batchNum });
        if (channels.length === 0) {
          currentDbOffset += BATCH_SIZE;
          continue;
        }
      }

      totals.matched += channels.length;
      logger.info(`[Batch ${batchNum + 1}] Fetched ${channels.length} channels (offset: ${currentDbOffset})`);

      // Tell the client how many candidates we've seen so far — this is
      // what lets the UI say "Tested X of Y" instead of a static
      // "Finding alternative...".
      writeLine({
        type: 'progress',
        phase: 'fetched',
        query: searchQuery,
        matched: totals.matched,
        tested: totals.tested,
        batch: batchNum + 1
      });

      // Apply relevance scoring for event searches
      if (homeTeam || awayTeam) {
        const scored = await scoreBatch(channels, {
          fetched: channelsResult.rows, homeTeam, awayTeam, homeAliases, awayAliases, scoringContext, totals, batchNum
        });
        channels = scored.channels;
        const { minScore } = scored;

        if (channels.length === 0) {
          logger.info(`[Batch ${batchNum + 1}] All channels filtered by relevance (minScore: ${minScore}), fetching next batch...`);
          currentDbOffset += BATCH_SIZE;
          continue;
        }

        if (batchNum === 0) logTopChannels(channels);
      }

      channels = collapseCopies(channels, batchNum);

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

      const found = await testBatch(channels, {
        res, writeLine, client, searchQuery, minHeight, batchNum, currentDbOffset, totals, testSingleChannel, recordOutcome, PARALLEL_TESTS
      });
      if (found) return;

      // Move to next batch
      currentDbOffset += BATCH_SIZE;

      // If we got fewer than BATCH_SIZE, we've exhausted results
      if (channelsResult.rows.length < BATCH_SIZE) {
        break;
      }
    }

    if (listOnly) {
      writeLine({ type: 'done', success: true, listOnly: true, candidates: listed.slice(0, listMax), matched: totals.matched });
      return res.end();
    }

    const errorMessage = emptyMessage({ totals, searchQuery, minHeight });

    logger.info(
      `[Find Alternative] Search exhausted: ${errorMessage} ` +
      `(epgAvailable=${totals.epgAvailable}, epgConfirmed=${totals.epgConfirmed})`
    );

    writeLine({
      type: 'done',
      success: false,
      error: 'No working streams found',
      message: errorMessage,
      tested: totals.tested,
      matched: totals.matched,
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
