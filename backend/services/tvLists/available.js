/** The Guide's channels, as something to add to a list: how many feeds this list could use, and what is on. */
const pg = require('../postgresService');
const logger = require('../../config/logger');
const { getChannels, DEFAULT_MARKET } = require('../guideService');
const { onAccounts } = require('./accountFeeds');

// What is on now is read from a 144 MB table. Out of memory (after a restart) that read took 12-30 s
// on 2026-12-29 and the channels never came. So they don't wait for it: titles that take longer than
// WAIT_MS are left out (`late`), the read goes on, and the page asks again.
const WAIT_MS = 1200;
const FRESH_MS = 60e3;
const titles = { at: 0, map: null, pending: null };

function onNow() {
  if (titles.map && Date.now() - titles.at < FRESH_MS) return Promise.resolve(titles.map);
  titles.pending ||= pg.query(`
      SELECT source_id || '|' || channel_id AS key, min(title) AS title FROM epg_guide_programs
       WHERE start_time <= now() AND stop_time > now() GROUP BY 1`)
    .then(({ rows }) => { titles.map = new Map(rows.map((r) => [r.key, r.title])); titles.at = Date.now(); return titles.map; })
    .catch((e) => { logger.warn(`[tv-lists] what is on now: ${e.message}`); return null; })
    .finally(() => { titles.pending = null; });
  return titles.pending;
}

async function within(promise, ms) {
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r(null), ms); });
  try { return await Promise.race([promise, late]); } finally { clearTimeout(timer); }
}

/** `{ channels, late }`; `late` means the titles are still being read. */
async function available(list, { waitMs = WAIT_MS } = {}) {
  const reading = onNow();
  const [channels, own] = await Promise.all([
    getChannels(list.user_id, DEFAULT_MARKET),
    list.source_ids && onAccounts(list.user_id, list.source_ids)
  ]);
  const now = await within(reading, waitMs);
  return {
    late: !now,
    channels: channels.map((c) => ({
      key: c.key, name: c.name, category: c.category, logo: c.logo,
      feed_count: own ? own.count(c.key) : c.feedCount, now: now?.get(c.key) || null
    }))
  };
}

module.exports = { available, forgetTitles: () => { titles.at = 0; titles.map = null; } };
