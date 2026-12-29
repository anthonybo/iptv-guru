const logger = require('../../../config/logger');

// ─── Brand-mode filter ─────────────────────────────────────────
// When the caller is searching for a TV-channel brand name (e.g.
// "ESPN" picked from the trending list), strip out per-event PPV
// entries (`ESPN+ | NBA: Lakers vs Warriors`), date-stamped
// archived feeds, and other noise so we land on the linear/24-7
// channel rather than a stale event channel that's no longer live.
function keepBrandChannels(channels, { searchQuery, aliasesArr, batchNum }) {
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
  return channels;
}

module.exports = { keepBrandChannels };
