/**
 * Outbound lookups for the VOD enrichment worker (tmdbEnrichmentService.js):
 * a throttled JSON fetch plus the IMDb suggest, Cinemeta and TVMaze calls.
 * The throttle state is module-level here, so every caller shares one gate.
 * Split out of tmdbEnrichmentService.js; behaviour unchanged.
 */

const fetch = require('node-fetch');
const logger = require('../../config/logger');
const { cleanProviderTitle } = require('./titles');

const IMDB_SUGGEST_BASE = 'https://v3.sg.media-imdb.com/suggestion';
const CINEMETA_BASE = 'https://v3-cinemeta.strem.io/meta';
const TVMAZE_LOOKUP_URL = 'https://api.tvmaze.com/lookup/shows';
const TVMAZE_SHOWS_URL = 'https://api.tvmaze.com/shows';
const THROTTLE_MS = 500;
const RATE_LIMIT_BACKOFF_MS = 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let lastApiCallAt = 0;
async function throttleGate() {
  const elapsed = Date.now() - lastApiCallAt;
  if (elapsed < THROTTLE_MS) await sleep(THROTTLE_MS - elapsed);
  lastApiCallAt = Date.now();
}

async function getJson(url, { timeoutMs = 15000 } = {}) {
  await throttleGate();
  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      'Accept': 'application/json',
      'User-Agent': 'Mozilla/5.0 (compatible; iptv-epg-matcher/1.0)'
    },
    timeout: timeoutMs
  });
  if (resp.status === 429) {
    const retryAfter = parseInt(resp.headers.get('retry-after') || '60', 10);
    logger.warn(`[enrich] rate-limited (429); backing off ${retryAfter}s`);
    await sleep(retryAfter * 1000);
    return getJson(url, { timeoutMs });
  }
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
  }
  const text = await resp.text();
  if (!text) return null;
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    logger.warn(`[enrich] non-JSON body (${text.length}b) from ${url.slice(0, 80)}`);
    if (/rate limit/i.test(text)) await sleep(RATE_LIMIT_BACKOFF_MS);
    return null;
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    logger.warn(`[enrich] JSON parse failed for ${url.slice(0, 80)}: ${e.message}`);
    return null;
  }
}

// IMDb suggestion endpoint expects a path of:
//   /suggestion/<first_char_of_slug>/<slug>.json
// where slug is the lower-cased title with non-alphanumeric chars
// replaced by underscores.
async function searchImdbSuggest(title) {
  const cleaned = cleanProviderTitle(title);
  if (!cleaned || cleaned.length < 2) return [];
  const slug = cleaned.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!slug) return [];
  const url = `${IMDB_SUGGEST_BASE}/${slug[0]}/${encodeURIComponent(slug)}.json`;
  try {
    const data = await getJson(url);
    return Array.isArray(data?.d) ? data.d : [];
  } catch (e) {
    logger.warn(`[enrich] IMDb suggest failed for "${cleaned}": ${e.message}`);
    return [];
  }
}

async function fetchCinemeta(kind, imdbId) {
  const url = `${CINEMETA_BASE}/${kind}/${encodeURIComponent(imdbId)}.json`;
  try {
    const data = await getJson(url, { timeoutMs: 20000 });
    return data?.meta || null;
  } catch (e) {
    logger.warn(`[enrich] Cinemeta ${kind}/${imdbId} failed: ${e.message}`);
    return null;
  }
}

// Fetch full cast (with character names + headshot URLs) from
// TVMaze for a TV series. Cinemeta only gives us cast names; TVMaze
// has properly-keyed person records with portraits. Free, no key,
// covers anything that aired on broadcast/cable/streaming.
//
// Returns an array of { name, character, image } objects, max 30
// entries, in TVMaze's billing order. Empty array if the series
// isn't in TVMaze (which happens for some non-English imports).
async function fetchTvmazeCast(imdbId) {
  if (!imdbId) return [];
  try {
    const lookup = await getJson(`${TVMAZE_LOOKUP_URL}?imdb=${encodeURIComponent(imdbId)}`);
    if (!lookup?.id) return [];
    const cast = await getJson(`${TVMAZE_SHOWS_URL}/${lookup.id}/cast`);
    if (!Array.isArray(cast)) return [];
    return cast
      .map((c) => ({
        name: c.person?.name || null,
        character: c.character?.name || null,
        image: c.person?.image?.original || c.person?.image?.medium || null
      }))
      .filter((c) => c.name)
      .slice(0, 30);
  } catch (e) {
    logger.warn(`[enrich] TVMaze cast lookup for ${imdbId} failed: ${e.message}`);
    return [];
  }
}

// Fetch per-episode metadata from Cinemeta for a series. Cinemeta
// returns episodes as a `videos` array with season+number+thumbnail+
// overview — fields the Xtream `get_series_info` endpoint often
// omits entirely. Used to backfill canonical episode stills after
// the lazy provider fetch persists the season/episode skeleton.
async function fetchCinemetaSeriesEpisodes(imdbId) {
  const meta = await fetchCinemeta('series', imdbId);
  const videos = Array.isArray(meta?.videos) ? meta.videos : [];
  return videos
    .map((v) => ({
      season: Number(v.season),
      episode: Number(v.number ?? v.episode),
      thumbnail: v.thumbnail || null,
      overview: v.overview || null,
      title: v.name || v.title || null,
      released: v.released ? String(v.released).slice(0, 10) : null
    }))
    .filter((v) => Number.isFinite(v.season) && Number.isFinite(v.episode));
}

module.exports = {
  getJson,
  searchImdbSuggest,
  fetchCinemeta,
  fetchTvmazeCast,
  fetchCinemetaSeriesEpisodes,
};
