const logger = require('../../../config/logger');
const { byRoom } = require('./testChannel');

/** Tests a ranked batch a few at a time. Returns true when one works and the answer was ended. */
async function testBatch(channels, {
  res, writeLine, client, searchQuery, minHeight, batchNum, currentDbOffset, totals, testSingleChannel, recordOutcome, PARALLEL_TESTS
}) {
  // Test channels in parallel batches
  for (let i = 0; i < channels.length; i += PARALLEL_TESTS) {
    if (client.gone) break;
    const chunk = channels.slice(i, i + PARALLEL_TESTS);
    writeLine({
      type: 'progress',
      phase: 'probing',
      batch: batchNum + 1,
      names: chunk.map((c) => c.name),
      position: i,
      total: channels.length,
      tested: totals.tested
    });
    const results = await Promise.all(chunk.map((channel, chunkIndex) => {
      const globalIndex = i + chunkIndex;
      logger.debug(`Testing channel: ${channel.name} from source ${channel.source_id} (${channel.source_type})`);
      return testSingleChannel(channel, globalIndex);
    }));

    totals.tested += chunk.length;

    // Per-chunk progress update so the UI can tick up in real time.
    writeLine({
      type: 'progress',
      phase: 'tested',
      query: searchQuery,
      tested: totals.tested,
      matched: totals.matched,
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
        totals.lowQuality++;
        continue;
      }

      logger.info(`✓ Found working channel: ${channel.name} (${streamHeight}p) after testing ${totals.tested} channels`);

      // Calculate next offset for future searches
      const nextSearchOffset = currentDbOffset + i + result.index + 1;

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
      res.end();
      return true;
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
  return false;
}

module.exports = { testBatch };
