/** The EPG page's guide sources: what each one gives, adding, turning off and removing them. */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const logger = require('../../config/logger');
const pg = require('../postgresService');
const { startSync } = require('../epgSyncService');
const { all, offered, idOf } = require('./catalog');

const CHECKER = path.join(__dirname, '../../workers/epgCheck.js');
const CACHE = path.join(__dirname, '../../cache/sync');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

function cleanUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw fail("That isn't a web address"); }
  if (!['http:', 'https:'].includes(url.protocol)) throw fail('The address starts with http:// or https://');
  return url.href;
}

/** Every source with its numbers. Those of accounts (a provider's own guide) are not in here. */
async function list(userId) {
  const sources = await all(pg, userId);
  const { rows: states } = await pg.query(`
    SELECT s.url, s.bytes, s.checked_at, s.changed_at, s.loaded_at, s.last_error, s.error_at, s.used, s.listings_until, s.load_seconds, s.logos, e.channel_count, e.program_count
      FROM epg_source_state s LEFT JOIN epg_sources e ON e.id = s.source_id WHERE s.url = ANY($1)`, [sources.map((s) => s.url)]);
  const { rows: guide } = await pg.query('SELECT epg_source_id AS id, count(*)::int AS n FROM epg_guide_channels WHERE user_id = $1 GROUP BY 1', [userId]);
  const state = new Map(states.map((s) => [s.url, s]));
  const inGuide = new Map(guide.map((g) => [g.id, g.n]));
  return sources.map(({ keep, keepPattern, rowId, ...s }) => {
    const n = state.get(s.url) || {};
    return {
      ...s, channels: n.channel_count ?? null, programs: n.program_count ?? null, used: n.used ?? null, inGuide: inGuide.get(s.id) || 0,
      bytes: n.bytes ? Number(n.bytes) : null, checkedAt: n.checked_at || null, changedAt: n.changed_at || null, loadedAt: n.loaded_at || null,
      until: n.listings_until || null, seconds: n.load_seconds ?? null, logos: n.logos || [], error: n.last_error || null, errorAt: n.error_at || null
    };
  });
}

/** Guides that can be added, those that bring the most first. One in use or turned off by hand is on the other shelf. */
async function options(userId) {
  const mine = await all(pg, userId);
  const have = new Set(mine.filter((s) => s.enabled || s.off).map((s) => s.url));
  const { rows } = await pg.query('SELECT url, channels, adds, bytes FROM guide_catalog_state');
  const state = new Map(rows.map((r) => [r.url, r]));
  const list = offered();
  for (const s of mine) if (s.removed && !list.some((o) => o.url === s.url)) list.push(s); // one that came with the app and was removed
  return list.filter((o) => !have.has(o.url)).map(({ url, title, country = null, kind = 'country' }) => {
    const n = state.get(url) || {};
    return { url, title, country, kind, channels: n.channels ?? null, adds: n.adds ?? null, bytes: n.bytes ? Number(n.bytes) : null };
  }).sort((a, b) => (b.adds || 0) - (a.adds || 0) || a.title.localeCompare(b.title));
}

/** Downloads a guide and says what is in it and what of it the user has, saving nothing. Runs apart: reading one takes seconds. */
async function check(userId, given, signal) {
  const url = cleanUrl(given);
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [CHECKER, url, String(userId)], { timeout: 110e3, maxBuffer: 4e6, signal }, (err, out) => {
      try {
        const said = JSON.parse(out);
        return said.error ? reject(fail(said.error)) : resolve({ url, ...said });
      } catch { return reject(fail(err?.killed ? 'That guide took too long to read. It may be too large to check here' : "That guide couldn't be read")); }
    });
  });
}

const choose = (url, { enabled = null, removed = false }) => pg.query(`
  INSERT INTO epg_source_choices (url, enabled, removed) VALUES ($1, $2, $3)
  ON CONFLICT (url) DO UPDATE SET enabled = $2, removed = $3, changed_at = now()`, [url, enabled, removed]);

async function add(userId, { url: given, name } = {}) {
  const url = cleanUrl(given);
  const known = (await all(pg, userId)).find((s) => s.url === url);
  if (known?.enabled) throw fail(`You already have it: ${known.name}`, 409);
  if (known?.builtIn) await choose(url, { enabled: true });
  else {
    const title = String(name || offered().find((o) => o.url === url)?.title || '').trim().slice(0, 120) || new URL(url).pathname.split('/').pop() || new URL(url).hostname;
    await pg.query(`INSERT INTO user_epg_sources (user_id, url, name, enabled) VALUES ($1, $2, $3, true)
      ON CONFLICT (user_id, url) DO UPDATE SET enabled = true`, [userId, url, title]);
  }
  refresh(idOf(url));
  return { id: idOf(url) };
}

async function find(userId, id) {
  const source = (await all(pg, userId)).find((s) => s.id === id);
  if (!source) throw fail('Guide source not found', 404);
  return source;
}

async function update(userId, id, changes = {}) {
  const s = await find(userId, id);
  if ('name' in changes && !s.builtIn) {
    const name = String(changes.name || '').trim().slice(0, 120);
    if (!name) throw fail('Give it a name');
    await pg.query('UPDATE user_epg_sources SET name = $3 WHERE user_id = $1 AND id = $2', [userId, s.rowId, name]);
  }
  if ('enabled' in changes) {
    const enabled = Boolean(changes.enabled);
    if (s.builtIn) await choose(s.url, { enabled });
    else await pg.query('UPDATE user_epg_sources SET enabled = $3 WHERE user_id = $1 AND id = $2', [userId, s.rowId, enabled]);
    refresh(enabled ? id : null); // off: the Guide's channels move to another source
  }
}

/** Its listings go too. A built-in one can be put back: turn it on again. */
async function remove(userId, id) {
  const s = await find(userId, id);
  const { rows: others } = await pg.query('SELECT 1 FROM user_epg_sources WHERE url = $1 AND user_id <> $2 AND enabled', [s.url, userId]);
  if (!others.length) {
    await forget(id, s.url).catch((err) => { throw err.code === '55P03' ? fail('It is being updated right now. Try again in a minute', 409) : err; });
  }
  await pg.query('DELETE FROM user_epg_sources WHERE user_id = $1 AND url = $2', [userId, s.url]);
  if (s.builtIn) await choose(s.url, { enabled: false, removed: true });
  if (s.enabled) refresh(); // the Guide may have used it: link those channels to another
}

/** Drops what was loaded from a source. Detached first: deleting row by row checks every other source's listings. */
async function forget(id, url) {
  const table = `epg_programs_p_${id}`; // an md5, so safe in SQL
  await pg.transaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '2min'");
    if ((await client.query('SELECT to_regclass($1) AS t', [table])).rows[0].t) {
      await client.query(`ALTER TABLE epg_programs DETACH PARTITION "${table}"`);
      await client.query(`DROP TABLE "${table}"`);
    }
    await client.query('DELETE FROM epg_channels WHERE source_id = $1', [id]);
    await client.query('DELETE FROM epg_sources WHERE id = $1', [id]);
    await client.query('DELETE FROM epg_source_state WHERE url = $1', [url]);
  });
  fs.rmSync(path.join(CACHE, `${id}.xmltv`), { force: true });
  logger.info(`[guide sources] removed what was loaded from ${id}`);
}

/** Checks one source now, or all of them. */
const refresh = (id) => startSync(id ? { only: id } : {});

module.exports = { list, options, check, add, update, remove, refresh, forget };
