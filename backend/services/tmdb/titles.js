/**
 * Title hygiene and matching helpers for the VOD enrichment worker
 * (tmdbEnrichmentService.js): provider-name cleanup, IMDb hit ranking,
 * same-title linking/failure marking, and Cinemeta field parsers.
 * Split out of tmdbEnrichmentService.js; behaviour unchanged.
 */

const postgresService = require('../postgresService');

// ─── Title hygiene ─────────────────────────────────────────────────

function normTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * The normalised provider names that are the same film as a matched row: its cleaned
 * title alone and with the year ("lovehard", "lovehard2021"). Matched EXACTLY against
 * other accounts' unmatched rows. The old "LIKE 'love%'" prefix merged different films
 * into one canonical title ("Love" (1972) took "Love Hard", "Love and Monsters"...).
 */
function sameTitleKeys(titleClean, year) {
  const t = normTitle(titleClean);
  if (!t) return [];
  return year ? [t, `${t}${year}`] : [t];
}
const NORM_NAME_SQL = "lower(regexp_replace(provider_name, '[^a-zA-Z0-9]+', '', 'g'))";

/** Give a matched title's canonical id to other accounts' unmatched copies with exactly the same name. */
async function linkSameTitle(table, idCol, canonId, keys) {
  if (!keys.length) return 0;
  const r = await postgresService.query(
    `UPDATE ${table} SET ${idCol} = $1, updated_at = NOW()
      WHERE ${idCol} IS NULL AND ${NORM_NAME_SQL} = ANY($2::text[])`, [canonId, keys]);
  return r.rowCount;
}

/**
 * No match for this row: remember it on the row and on every unmatched row with exactly
 * the same name, so they leave the worker's queue (and survive a restart).
 */
async function markFailed(table, idCol, rowId, keys) {
  await postgresService.query(`UPDATE ${table} SET enrich_failed_at = NOW() WHERE id = $1`, [rowId]);
  if (keys.length) {
    await postgresService.query(
      `UPDATE ${table} SET enrich_failed_at = NOW()
        WHERE ${idCol} IS NULL AND enrich_failed_at IS NULL AND ${NORM_NAME_SQL} = ANY($1::text[])`, [keys]);
  }
}

function cleanProviderTitle(title) {
  if (!title) return '';
  let s = String(title);
  s = s.replace(/^\s*\[[^\]]+\]\s*/g, '');
  s = s.replace(/\s*\((19|20)\d{2}\)\s*$/, '').replace(/\s+(19|20)\d{2}\s*$/, '');
  s = s.replace(/\b(4K|UHD|HDR|FHD|HD|SD|1080P|720P|2160P|480P|REMUX|BLURAY)\b/gi, '');
  s = s.replace(/\s*\([A-Z]{2,3}\)\s*$/i, '');
  s = s.replace(/\s+-\s+(19|20)\d{2}\s*$/, '');
  return s.replace(/\s+/g, ' ').trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  const prev = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    let curr = i;
    let prevDiag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = prev[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr = Math.min(prev[j] + 1, prev[j - 1] + 1, prevDiag + cost);
      prevDiag = tmp;
      prev[j] = curr;
    }
  }
  return prev[n];
}

function pickBestImdbHit(hits, expectedTitle, expectedYear, allowedTypes) {
  if (!hits.length) return null;
  const target = normTitle(expectedTitle);
  let best = null;
  let bestLev = Infinity;
  let bestScore = Infinity;
  for (const h of hits) {
    if (allowedTypes && !allowedTypes.has(h.q)) continue;
    if (!h.id || !String(h.id).startsWith('tt')) continue;
    const lev = levenshtein(normTitle(h.l || ''), target);
    // Year penalty is for RANKING ties between same-titled entries,
    // not for filtering. Only applied when we have a year to match
    // against — provider names commonly lack year for series, and
    // we shouldn't reject every TV match just because we don't have
    // a year to verify with.
    const yearPenalty = (expectedYear && h.y)
      ? Math.abs(expectedYear - h.y) * 30
      : 0;
    const score = lev + yearPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestLev = lev;
      best = h;
    }
  }
  // Reject by Levenshtein alone — title fuzz exceeding the threshold
  // means no year coincidence would rescue it. Threshold scales with
  // title length: floor of 8 chars for short titles.
  if (best && bestLev > Math.max(8, target.length * 0.7)) {
    return null;
  }
  return best;
}

// Strip HTML out of Cinemeta descriptions (occasionally has <br/>).
function stripHtml(html) {
  if (!html) return null;
  return String(html).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() || null;
}

// Parse "119 min" → 7140
function parseRuntimeSecs(s) {
  if (!s) return null;
  const m = String(s).match(/(\d+)\s*min/i);
  return m ? parseInt(m[1], 10) * 60 : null;
}

function parseYear(s) {
  if (!s) return null;
  const m = String(s).match(/(\d{4})/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  return (y >= 1900 && y <= new Date().getFullYear() + 5) ? y : null;
}

module.exports = {
  normTitle,
  sameTitleKeys,
  NORM_NAME_SQL,
  linkSameTitle,
  markFailed,
  cleanProviderTitle,
  levenshtein,
  pickBestImdbHit,
  stripHtml,
  parseRuntimeSecs,
  parseYear,
};
