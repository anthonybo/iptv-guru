const FuzzySet = require('fuzzyset');
const { scrub, wordContains } = require('./text');
const { scoreLeagueContext } = require('./leagues');

// Score for each alias tier when a hit is found. Only the highest
// tier wins — we don't sum across tiers, so a channel named "Colorado
// Rapids" scores 150 (full) not 150+100+50 (full + mascot + city).
const TIER_SCORE = {
  full:   150,
  mascot: 100,
  abbr:   100,
  manual: 100,
  short:  80,
  city:   50
};

// Order we try tiers when scoring a team against a scrubbed text.
// Higher-confidence tiers first so the first hit wins.
const TIER_ORDER = ['full', 'mascot', 'abbr', 'manual', 'short', 'city'];

/**
 * Stage-cascade score for one team's tiered alias bundle against a
 * scrubbed target text. Takes an object with per-tier alias lists
 * and returns { score, stage, tier, matched }.
 *
 * Accepts either the new tiered shape or a legacy flat array (treated
 * as 'manual' tier) for back-compat with callers that haven't migrated.
 */
function scoreAliases(scrubbed, aliasesOrBundle) {
  if (!scrubbed) return { score: 0, stage: null, tier: null, matched: null };

  // Normalise input: legacy array → synthetic manual bundle.
  const tiered = Array.isArray(aliasesOrBundle)
    ? { full: [], mascot: [], abbr: [], manual: aliasesOrBundle.map(String), short: [], city: [] }
    : (aliasesOrBundle || null);
  if (!tiered) return { score: 0, stage: null, tier: null, matched: null };

  // Try tiers in confidence order.
  for (const tier of TIER_ORDER) {
    const list = tiered[tier] || [];
    if (list.length === 0) continue;
    const tierScore = TIER_SCORE[tier] || 50;

    for (const alias of list) {
      if (!alias) continue;
      const a = String(alias).toLowerCase();

      if (a.length < 2) continue;

      // Multi-word aliases: substring match counts as whole phrase.
      // Single-word aliases must be word-bounded so "LA" doesn't match
      // "class", "york" doesn't match "yorkshire", etc.
      const hit = a.includes(' ')
        ? scrubbed.includes(a)
        : wordContains(scrubbed, a);

      if (hit) return { score: tierScore, stage: 'literal', tier, matched: alias };
    }
  }

  // Fuzzy fallback — only when NO literal hit at any tier. Run against
  // the canonical full and mascot terms (the ones we most want typo
  // tolerance for); city/abbr fuzzy is more noise than signal.
  const fuzzyCandidates = [
    ...(tiered.full || []),
    ...(tiered.mascot || [])
  ].filter(a => a && String(a).length >= 4);
  if (fuzzyCandidates.length > 0) {
    const words = scrubbed.split(/[\s|:@\-\/]+/).filter(w => w.length >= 3);
    if (words.length > 0) {
      const fuzzy = FuzzySet(words);
      let best = 0;
      let bestAlias = null;
      for (const alias of fuzzyCandidates) {
        const hit = fuzzy.get(String(alias).toLowerCase(), null, 0.8);
        if (hit && hit.length > 0) {
          const s = Math.round(hit[0][0] * 70);
          if (s > best) { best = s; bestAlias = alias; }
        }
      }
      if (best > 0) return { score: best, stage: 'fuzzy', tier: 'fuzzy', matched: bestAlias };
    }
  }

  return { score: 0, stage: null, tier: null, matched: null };
}

/**
 * Score a block of text (channel name OR EPG program title) against
 * two team alias bundles + context. Pure function — safe to call
 * twice and combine the results.
 *
 * Accepts either the new tiered bundle shape (`{full, mascot, abbr,
 * short, manual, city}`) or a legacy flat array (treated as manual
 * tier) for back-compat with older callers.
 */
function scoreText(text, homeAliases, awayAliases, context = {}) {
  const scrubbed = scrub(text);
  if (!scrubbed) {
    return {
      score: 0,
      homeStage: null, awayStage: null,
      homeTier: null, awayTier: null,
      homeMatch: null, awayMatch: null,
      leagueBonus: 0, bothTeamsBonus: 0
    };
  }

  const home = scoreAliases(scrubbed, homeAliases);
  const away = scoreAliases(scrubbed, awayAliases);

  // Both-teams bonus — but only when BOTH hits are at a meaningful
  // tier. Two city-only hits ("Colorado" + "Los Angeles" in a travel
  // show named "Colorado to Los Angeles") would otherwise score 50+50+200=300
  // and falsely beat real team channels.
  const homeMeaningful = home.tier && home.tier !== 'city';
  const awayMeaningful = away.tier && away.tier !== 'city';
  const bothTeamsBonus = (homeMeaningful && awayMeaningful) ? 200 : 0;

  const leagueBonus = scoreLeagueContext(scrubbed, context.sportType, context.leagueName);

  return {
    score: home.score + away.score + bothTeamsBonus + leagueBonus,
    homeStage: home.stage,
    awayStage: away.stage,
    homeTier: home.tier,
    awayTier: away.tier,
    homeMatch: home.matched,
    awayMatch: away.matched,
    leagueBonus,
    bothTeamsBonus
  };
}

module.exports = { scoreAliases, scoreText };
