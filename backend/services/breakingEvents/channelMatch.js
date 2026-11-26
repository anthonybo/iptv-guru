/**
 * Per-user channel resolution for breaking events. Split out of index.js;
 * behaviour unchanged.
 */

const logger = require('../../config/logger');
const pg = require('../postgresService');

/* ────────── Channel resolution (per-user) ──────────────────────────── */

/**
 * For each event, look up the user's iptv_channels for any of the
 * channel_hints. Returns the event with a `channels` array of
 * { id, name, sourceId, sourceName } tuples (top 3 per event).
 */
async function attachChannelMatches(userId, events) {
  if (!userId || !Array.isArray(events) || events.length === 0) return events;

  // Collect unique normalized hints across all events
  const hintSet = new Set();
  for (const e of events) {
    for (const h of e.channel_hints || []) {
      const norm = String(h).trim();
      if (norm) hintSet.add(norm);
    }
  }
  if (hintSet.size === 0) return events;

  // Resolve hints against the user's channel catalog.
  //
  // We hit `iptv_channels_search` (denormalised shadow with user_id +
  // name_tsv GIN index) for fast token-based matching. A LATERAL join
  // caps each hint at 25 raw matches before the planner gives up, then
  // JS dedupes by normalized name so we don't fill the top 3 with
  // `:ESPN+ 103`, `:ESPN+ 104`, `:ESPN+ 105` near-duplicates.
  //
  // Hint scoring (highest wins):
  //   • word-boundary regex match (`\mESPN\M` in `US: ESPN HD`)   → 0.95
  //   • substring (lower(name) LIKE '%espn%')                     → 0.85
  //   • fallback nothing → row never reaches us via the tsv filter
  //
  // tsvector predicate handles the actual GIN-indexed prefilter so we
  // never scan all 850k channels.
  const hints = Array.from(hintSet);
  const sql = `
    WITH input AS (
      SELECT unnest($1::text[]) AS hint, generate_series(1, array_length($1, 1)) AS ord
    )
    SELECT
      input.hint              AS hint,
      input.ord               AS hint_ord,
      m.channel_id            AS channel_id,
      m.name                  AS name,
      m.source_id             AS source_id,
      m.stream_url            AS stream_url,
      m.logo_url              AS logo_url,
      s.name                  AS source_name,
      s.type                  AS source_type,
      m.sim                   AS sim
    FROM input
    JOIN LATERAL (
      SELECT
        c.channel_id,
        c.name,
        c.source_id,
        c.stream_url,
        c.logo_url,
        CASE
          WHEN lower(c.name) ~ ('\\m' || lower(input.hint) || '\\M') THEN 0.95
          WHEN lower(c.name) LIKE '%' || lower(input.hint) || '%'    THEN 0.85
          ELSE 0
        END AS sim
      FROM iptv_channels_search c
      WHERE c.user_id = $2
        AND c.name_tsv @@ plainto_tsquery('simple', input.hint)
        AND c.name NOT ILIKE '%.mp4%'
        AND c.stream_url IS NOT NULL
      ORDER BY sim DESC, length(c.name) ASC
      LIMIT 25
    ) m ON true
    LEFT JOIN iptv_sources s ON s.id = m.source_id
    WHERE m.sim > 0
    ORDER BY input.ord, m.sim DESC, length(m.name) ASC
  `;

  let rows = [];
  try {
    const result = await pg.query(sql, [hints, userId]);
    rows = result.rows || [];
  } catch (err) {
    logger.warn(`[BreakingEvents] channel match query failed: ${err.message}`);
    return events;
  }

  // Group: hint → up to 3 DISTINCT-by-normalized-name channels.
  // De-dup key: collapse whitespace, strip surrounding punctuation, lower.
  const normalizeName = (n) => String(n || '')
    .toLowerCase()
    .replace(/[^\w\s+]/g, ' ')    // drop punctuation except + (for ESPN+)
    .replace(/\s+/g, ' ')
    .trim();

  const byHint = new Map();
  // 4 channels per hint (was 3). With most LA hints resolving to
  // 2–3 catalog variants ("US: KTLA", "CAR: KTLA", "|CA| KTLA"),
  // bumping to 4 keeps quality high without flooding.
  const PER_HINT = 4;
  for (const r of rows) {
    const list = byHint.get(r.hint) || [];
    if (list.length >= PER_HINT) continue;
    const norm = normalizeName(r.name);
    if (list.some((x) => normalizeName(x.name) === norm)) continue;
    list.push({
      id: r.channel_id,
      name: r.name,
      sourceId: r.source_id,
      sourceName: r.source_name,
      sourceType: r.source_type,    // 'xtream' | 'stalker' | 'm3u' — backend POST fills source auth from this
      url: r.stream_url,            // required by the multiview POST validator
      logo: r.logo_url,
      similarity: Number(r.sim) || 0
    });
    byHint.set(r.hint, list);
  }

  // Attach to each event. Dedupe channels across multiple hints — the
  // same event may surface ESPN via two different hints. Cap at 10
  // per event so a local incident in LA (5+ affiliates × 2–3 variants
  // each) can show every option without scrolling off-screen.
  const PER_EVENT = 10;
  return events.map((e) => {
    const seen = new Set();
    const channels = [];
    for (const h of e.channel_hints || []) {
      const matches = byHint.get(h) || [];
      for (const m of matches) {
        const key = `${m.sourceId}::${m.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        channels.push({ ...m, matched_hint: h });
        if (channels.length >= PER_EVENT) break;
      }
      if (channels.length >= PER_EVENT) break;
    }
    return { ...e, channels };
  });
}

module.exports = { attachChannelMatches };
