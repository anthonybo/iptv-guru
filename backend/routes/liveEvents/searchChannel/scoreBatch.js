const logger = require('../../../config/logger');
const { calculateRelevanceScore } = require('../../../utils/channelScoring');
const teamMatcher = require('../../../utils/teamMatcher');
const { getAiringTitles } = require('../../../services/epgAiringNowService');

/** Scores a batch for a game and drops what cannot be it. Counts guide coverage in `totals`. */
async function scoreBatch(channels, { fetched, homeTeam, awayTeam, homeAliases, awayAliases, scoringContext, totals, batchNum }) {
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
      if (result.details.hasEpgProgram) totals.epgAvailable++;
      if (result.details.epgConfirmed) totals.epgConfirmed++;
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
    const droppedSample = fetched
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

  return { channels, minScore };
}

/** The first batch's best five, with where their points came from. */
function logTopChannels(channels) {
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

module.exports = { scoreBatch, logTopChannels };
