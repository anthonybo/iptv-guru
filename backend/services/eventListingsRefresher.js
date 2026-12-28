/**
 * Event-listings refresher.
 *
 * Providers carry today's games as per-game channels ("US (ESPN+ 282) |
 * Big East: Providence vs. Old Dominion (2026-09-18)") and rename those slots
 * every day. A channel list refreshed two days ago therefore has no channel
 * named for today's game, and Play fails with millions of channels on file:
 * on 2026-10-20, the day after a full refresh, 26 searches found a stream and
 * 10 gave up; on 2026-10-21, 7 found one and 21 gave up.
 *
 * A full refresh of every account takes hours. This refreshes only the
 * sports/event categories (one small get_live_streams call per category),
 * per PROVIDER: accounts on one host share one catalog (46 of this user's
 * accounts are on one host), so the categories are fetched once through the
 * host's best account and copied to its other accounts with their own
 * credentials. Different providers carry different games, so a cycle tops up
 * until TARGET_HOSTS providers are fresh: four games at once, with every
 * account of those providers as a backup connection.
 *
 * refreshForEvent() is the just-in-time version Play calls when nothing is
 * named for today's game: the carrier's categories on the top few accounts,
 * bounded in time.
 *
 * Stalker portals are not covered: their per-genre listing needs a handshake
 * per call and they hold few per-game channels in this catalog.
 */
const fetch = require('node-fetch');
const logger = require('../config/logger');
const postgresService = require('./postgresService');

const TARGET_HOSTS = parseInt(process.env.EVENT_REFRESH_TARGET_HOSTS, 10) || 4;
const FRESH_MS = (parseInt(process.env.EVENT_REFRESH_FRESH_MINUTES, 10) || 120) * 60 * 1000;
const MAX_CATEGORIES = 40;
const RICH_MIN = 100; // per-game channels for an account to count as a fallback
// Accounts per provider that get the fresh listings: four games at once with
// backups needs a few connections per provider, not every account. Each
// copy is a write into the search table and its text indexes (measured 1-3
// minutes for 2,546 rows under read load), so copying to all 46 accounts of
// one provider was not light.
const ACCOUNTS_PER_HOST = parseInt(process.env.EVENT_REFRESH_ACCOUNTS_PER_HOST, 10) || 4;
const CALL_GAP_MS = 300; // between API calls to one provider
const SOURCE_GAP_MS = 2000; // between accounts
const RATE_LIMIT_BACKOFF_MS = 6 * 60 * 60 * 1000;

const XTREAM_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  Accept: 'application/json'
};

// Categories that hold games: per-game slots (ESPN+, PPV, league passes,
// "Events") and league/sport groups. Linear entertainment, news, kids,
// regional and VOD-like groups are left to the full refresh.
const EVENT_CATEGORY_RE = new RegExp([
  'espn\\s*\\+', 'espn\\s*plus', 'ppv', 'pay[\\s-]?per[\\s-]?view', '\\bevents?\\b', 'live\\s*event',
  '\\bncaa', 'college', '\\bnfl\\b', '\\bnba\\b', '\\bwnba\\b', '\\bnhl\\b', '\\bmlb\\b', '\\bmls\\b',
  '\\bufc\\b', 'boxing', '\\bdazn\\b', 'flo\\s*sports', 'paramount', 'peacock', '\\bacc\\s*n', 'b1g', 'big\\s*ten\\s*\\+',
  'sec\\s*\\+', 'league\\s*pass', 'game\\s*pass', 'center\\s*ice', 'sunday\\s*ticket', 'fubo', 'tsn\\+?', 'sportsnet\\+',
  'soccer', 'futbol', 'f[uú]tbol', '\\bepl\\b', 'premier\\s*league', 'champions', 'liga', 'serie\\s*a', 'bundesliga', 'ligue\\s*1',
  'tennis', 'golf', 'rugby', 'cricket', 'nascar', 'formula', '\\bf1\\b', 'motor', 'wrestling', 'wwe', '\\baew\\b'
].join('|'), 'i');

// Carrier → category words, for a just-in-time refresh of one game.
function carrierCategoryRe(broadcasts) {
  const words = [];
  for (const b of broadcasts || []) {
    const s = String(b || '').toLowerCase();
    if (/espn\s*\+|espn\+/.test(s)) words.push('espn\\s*\\+', 'espn\\s*plus');
    else if (/paramount/.test(s)) words.push('paramount');
    else if (/peacock/.test(s)) words.push('peacock');
    else if (/accnx|acc network/.test(s)) words.push('\\bacc', 'espn\\s*\\+', 'espn\\s*plus');
    else if (/dazn/.test(s)) words.push('dazn');
    else if (/league pass/.test(s)) words.push('league\\s*pass', '\\bnba\\b');
    else if (/flo/.test(s)) words.push('flo');
    else if (s) words.push(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }
  // Always include generic event/PPV groups: providers file overflow there.
  words.push('\\bevents?\\b', 'ppv');
  return new RegExp(words.join('|'), 'i');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function baseUrl(url) {
  let u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  u = u.replace(/\/(player_api\.php|get\.php).*$/i, '');
  return u.endsWith('/') ? u : `${u}/`;
}

class ProviderBusy extends Error {}

async function xtreamCall(source, action, extra = '', timeout = 20000) {
  const url = `${baseUrl(source.url)}player_api.php?username=${encodeURIComponent(source.username)}&password=${encodeURIComponent(source.password)}&action=${action}${extra}`;
  const res = await fetch(url, { headers: XTREAM_HEADERS, timeout });
  if (res.status === 403 || res.status === 429) throw new ProviderBusy(`HTTP ${res.status}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('unexpected response');
  return data;
}

function toRow(source, ch, categoryName) {
  const root = baseUrl(source.url);
  const type = ch.stream_type || 'live';
  return {
    id: `xtream_${ch.stream_id}`,
    name: String(ch.name || `Channel ${ch.stream_id}`).trim(),
    logo: ch.stream_icon || '',
    url: `${root}${type}/${source.username}/${source.password}/${ch.stream_id}${type === 'live' ? '.ts' : ''}`,
    group_title: categoryName,
    category: categoryName,
    tvg_id: ch.epg_channel_id || '',
    tvg_name: ch.name || '',
    source_type: 'xtream',
    source_username: source.username,
    source_password: source.password,
    source_url: source.url,
    source_mac: null
  };
}

async function markSource(sourceId, fields) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
  await postgresService.query(`UPDATE iptv_sources SET ${sets} WHERE id = $1`, [sourceId, ...keys.map((k) => fields[k])]);
}

// One provider can answer on several ports (daleplay.vip and :8080).
const hostOf = (url) => { try { return new URL(baseUrl(url)).hostname.toLowerCase(); } catch { return String(url || ''); } };

// The same channel row for another account on the same provider: only the
// credentials in the stream URL and the source fields differ.
function forAccount(row, from, to) {
  const swap = `/${from.username}/${from.password}/`;
  return {
    ...row,
    url: row.url.replace(baseUrl(from.url), baseUrl(to.url)).split(swap).join(`/${to.username}/${to.password}/`),
    source_username: to.username,
    source_password: to.password,
    source_url: to.url
  };
}

// Fetch the event categories through one account: { picked, done, streams }
// where streams are [categoryName, rawStream] pairs.
async function fetchEventStreams(source, categoryRe, deadline) {
  const cats = await xtreamCall(source, 'get_live_categories');
  const picked = cats
    .filter((c) => c && c.category_id != null && categoryRe.test(String(c.category_name || '')))
    .slice(0, MAX_CATEGORIES);
  const done = [];
  const streams = [];
  for (const cat of picked) {
    if (deadline && Date.now() > deadline) break;
    await sleep(CALL_GAP_MS);
    const name = String(cat.category_name || '').trim() || 'Uncategorized';
    const list = await xtreamCall(source, 'get_live_streams', `&category_id=${encodeURIComponent(cat.category_id)}`);
    for (const ch of list) if (ch && ch.stream_id != null && ch.name) streams.push([name, ch]);
    done.push(name);
  }
  return { picked, done, streams };
}

/**
 * Refresh the event categories (or those matching `categoryRe`) of one
 * provider: fetched through `source`, saved to it and to `siblings` (other
 * accounts on the same host). Returns { ok, channels, categories, accounts, ms, error }.
 */
async function refreshSource(source, { categoryRe = EVENT_CATEGORY_RE, deadline = null, siblings = [], fullPass = categoryRe === EVENT_CATEGORY_RE } = {}) {
  const t0 = Date.now();
  try {
    const { picked, done, streams } = await fetchEventStreams(source, categoryRe, deadline);
    const accounts = [source, ...siblings];
    if (picked.length === 0) {
      if (fullPass) {
        for (const a of accounts) {
          await markSource(a.id, { event_refresh_at: new Date(), event_refresh_status: 'no_event_categories', event_refresh_error: null, event_channel_count: 0, event_refresh_ms: Date.now() - t0 });
        }
      }
      return { ok: true, channels: 0, categories: 0, accounts: accounts.length, ms: Date.now() - t0 };
    }
    const rows = streams.map(([name, ch]) => toRow(source, ch, name));
    let written = 0;
    for (const a of accounts) {
      // Only the categories actually fetched are replaced, so a deadline cut
      // never wipes a category we did not reach.
      const own = a.id === source.id ? rows : rows.map((r) => forAccount(r, source, a));
      const w0 = Date.now();
      try {
        // Background: an account being added gets the save slot first.
        await postgresService.replaceChannelGroups(a.id, done, own, { background: true });
      } catch (err) {
        // One account's write failing must not lose the others.
        logger.warn(`[EventListings] Source ${a.id}: save failed after ${Date.now() - w0}ms — ${err.message}`);
        if (a.id === source.id) throw err;
        continue;
      }
      written += 1;
      logger.info(`[EventListings] Source ${a.id}: saved ${own.length} rows in ${Date.now() - w0}ms`);
      await markSource(a.id, {
        ...(fullPass ? { event_refresh_at: new Date(), event_categories: JSON.stringify(picked.map((c) => String(c.category_name || '').trim())), event_channel_count: rows.length } : {}),
        event_refresh_status: 'success',
        event_refresh_error: null,
        event_refresh_ms: Date.now() - t0
      });
    }
    const ms = Date.now() - t0;
    logger.info(`[EventListings] ${hostOf(source.url)} via source ${source.id}: ${rows.length} channels in ${done.length}/${picked.length} categories → ${written}/${accounts.length} account(s) (${ms}ms)`);
    return { ok: true, channels: rows.length, categories: done.length, accounts: written, ms };
  } catch (err) {
    const busy = err instanceof ProviderBusy;
    await markSource(source.id, {
      event_refresh_status: busy ? 'rate_limited' : 'error',
      event_refresh_error: String(err.message || err).slice(0, 300),
      ...(busy ? { event_refresh_at: new Date() } : {})
    }).catch(() => {});
    logger.warn(`[EventListings] Source ${source.id}: ${busy ? 'provider busy' : 'failed'} — ${err.message}`);
    return { ok: false, error: err.message, busy, ms: Date.now() - t0 };
  }
}

// ─── Settings ─────────────────────────────────────────────────────────
// Per user, from the Multi-View "Game listings" panel (migration 060).
const DEFAULT_SETTINGS = { targetProviders: TARGET_HOSTS, accountsPerProvider: ACCOUNTS_PER_HOST, extraCategories: [], paused: false };

async function getSettings(userId) {
  if (!userId) return { ...DEFAULT_SETTINGS };
  const { rows } = await postgresService.query('SELECT * FROM event_listings_settings WHERE user_id = $1', [userId]);
  const r = rows[0];
  if (!r) return { ...DEFAULT_SETTINGS };
  return {
    targetProviders: r.target_providers,
    accountsPerProvider: r.accounts_per_provider,
    extraCategories: r.extra_categories || [],
    paused: r.paused
  };
}

async function saveSettings(userId, patch = {}) {
  const cur = await getSettings(userId);
  const clamp = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const next = {
    targetProviders: clamp(patch.targetProviders ?? cur.targetProviders, 1, 30, cur.targetProviders),
    accountsPerProvider: clamp(patch.accountsPerProvider ?? cur.accountsPerProvider, 1, 20, cur.accountsPerProvider),
    extraCategories: Array.isArray(patch.extraCategories)
      ? [...new Set(patch.extraCategories.map((c) => String(c || '').trim()).filter(Boolean))].slice(0, 30)
      : cur.extraCategories,
    paused: typeof patch.paused === 'boolean' ? patch.paused : cur.paused
  };
  await postgresService.query(`
    INSERT INTO event_listings_settings (user_id, target_providers, accounts_per_provider, extra_categories, paused, updated_at)
    VALUES ($1, $2, $3, $4, $5, NOW())
    ON CONFLICT (user_id) DO UPDATE SET target_providers = EXCLUDED.target_providers,
      accounts_per_provider = EXCLUDED.accounts_per_provider, extra_categories = EXCLUDED.extra_categories,
      paused = EXCLUDED.paused, updated_at = NOW()
  `, [userId, next.targetProviders, next.accountsPerProvider, next.extraCategories, next.paused]);
  return next;
}

// Sports/events, plus the user's extra category words ("News", "Kids").
function categoryReFor(settings) {
  const extra = (settings.extraCategories || []).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'));
  return extra.length ? new RegExp(`${EVENT_CATEGORY_RE.source}|${extra.join('|')}`, 'i') : EVENT_CATEGORY_RE;
}

// ─── Accounts ─────────────────────────────────────────────────────────
const SOURCE_COLUMNS = `id, user_id, name, nickname, url, username, password, exp_date, max_connections, active_connections,
  priority, is_active, last_refresh_status, last_successful_refresh, channel_count,
  event_refresh_at, event_refresh_status, event_refresh_error, event_channel_count, event_refresh_ms`;

// Why an account is left out of the rotation, or null when it is eligible.
function exclusionOf(s, now = Date.now()) {
  if (s.is_active === false) return 'inactive';
  if (!s.username || !s.password) return 'no credentials';
  if (s.last_refresh_status === 'error') return 'account failing';
  const exp = parseInt(s.exp_date, 10);
  if (exp > 0 && exp * 1000 < now) return 'expired';
  if (s.event_refresh_status === 'rate_limited' && s.event_refresh_at && now - new Date(s.event_refresh_at).getTime() < RATE_LIMIT_BACKOFF_MS) return 'provider busy (retry later)';
  return null;
}

// All of a user's Xtream accounts, best first: accounts known to carry many
// per-game channels, then ones not yet looked at, then the ones with few or
// none; within that the user's own order, then more connections.
async function allSources(userId = null) {
  const { rows } = await postgresService.query(`
    SELECT ${SOURCE_COLUMNS}
      FROM iptv_sources
     WHERE type = 'xtream'
       AND ($1::int IS NULL OR user_id = $1)
     ORDER BY (CASE WHEN event_channel_count >= ${RICH_MIN} THEN 0
                    WHEN event_channel_count IS NULL THEN 1
                    ELSE 2 END),
              COALESCE(priority, 9999),
              COALESCE(max_connections, 1) DESC,
              COALESCE(event_channel_count, 0) DESC,
              id
  `, [userId]);
  return rows;
}

async function rankedSources(userId = null) {
  const now = Date.now();
  return (await allSources(userId)).filter((s) => !exclusionOf(s, now));
}

// Only an account with a real set of per-game channels counts as fresh.
const isFresh = (s, now = Date.now()) =>
  s.event_refresh_status === 'success' && (s.event_channel_count || 0) >= RICH_MIN &&
  s.event_refresh_at && now - new Date(s.event_refresh_at).getTime() < FRESH_MS;

// Accounts grouped by provider host, hosts in the order of their best account.
function byHost(sources) {
  const hosts = new Map();
  for (const s of sources) {
    const h = hostOf(s.url);
    if (!hosts.has(h)) hosts.set(h, []);
    hosts.get(h).push(s);
  }
  return [...hosts.entries()];
}

const hostIsFresh = (accounts, perHost, now) => accounts.length > 0 && accounts.slice(0, perHost).every((a) => isFresh(a, now));
const hostHasNoEvents = (accounts) => accounts.some((a) => a.event_refresh_status === 'no_event_categories');

// ─── Queue ────────────────────────────────────────────────────────────
// One provider at a time, in order. A cycle queues the stale providers it
// needs; the panel can queue one provider to the front, or a full pass.
const queue = []; // { userId, host, reason, force, addedAt }
let current = null; // { userId, host, reason, startedAt, via }
let draining = null;
const recent = []; // last results, newest first
const lastCycleByUser = new Map();

function enqueue(item, { front = false } = {}) {
  const dup = queue.findIndex((q) => q.userId === item.userId && q.host === item.host);
  if (dup >= 0) {
    if (!front) return false;
    queue.splice(dup, 1);
  }
  if (current && current.userId === item.userId && current.host === item.host) return false;
  const entry = { ...item, addedAt: new Date().toISOString() };
  if (front) queue.unshift(entry); else queue.push(entry);
  return true;
}

async function refreshHost(item) {
  const settings = await getSettings(item.userId);
  const accounts = (await rankedSources(item.userId)).filter((a) => hostOf(a.url) === item.host);
  if (accounts.length === 0) return { ok: false, error: 'no eligible accounts' };
  const perHost = settings.accountsPerProvider;
  const re = categoryReFor(settings);
  let result = null;
  for (const via of accounts.slice(0, 3)) {
    current = { ...item, startedAt: new Date().toISOString(), via: via.id };
    result = await refreshSource(via, {
      categoryRe: re,
      fullPass: true,
      siblings: accounts.filter((a) => a.id !== via.id).slice(0, perHost - 1)
    });
    if (result.ok) break;
    await sleep(SOURCE_GAP_MS);
  }
  if (!result?.ok) logger.info(`[EventListings] ${item.host}: no account answered`);
  return result;
}

function drain() {
  if (draining) return draining;
  draining = (async () => {
    try {
      while (queue.length > 0) {
        const item = queue.shift();
        const started = Date.now();
        let result;
        try {
          result = await refreshHost(item);
        } catch (err) {
          result = { ok: false, error: err.message };
          logger.error(`[EventListings] ${item.host}: ${err.message}`);
        }
        recent.unshift({ host: item.host, userId: item.userId, reason: item.reason, ok: Boolean(result?.ok), channels: result?.channels || 0, accounts: result?.accounts || 0, error: result?.error || null, ms: Date.now() - started, at: new Date().toISOString() });
        recent.length = Math.min(recent.length, 20);
        current = null;
        await sleep(SOURCE_GAP_MS);
      }
    } finally {
      current = null;
      draining = null;
    }
  })();
  return draining;
}

/**
 * Top each user up to their target of fresh providers: queue stale providers
 * in rank order and work through them, queuing the next ones when a provider
 * turns out to carry too few games, until the target is met or none are left.
 */
const cyclesRunning = new Set();
async function runCycle(trigger = 'scheduled', { userId = null, force = false } = {}) {
  const key = userId || 'all';
  if (cyclesRunning.has(key)) return [{ skipped: 'already running' }];
  cyclesRunning.add(key);
  try {
    return await runCycleInner(trigger, { userId, force });
  } finally {
    cyclesRunning.delete(key);
  }
}
async function runCycleInner(trigger, { userId, force }) {
  const users = userId ? [userId] : (await postgresService.query(
    "SELECT DISTINCT user_id FROM iptv_sources WHERE type = 'xtream' AND user_id IS NOT NULL"
  )).rows.map((r) => r.user_id);
  const summaries = [];
  for (const uid of users) {
    const settings = await getSettings(uid);
    if (settings.paused && !force) continue;
    const started = Date.now();
    const tried = new Set();
    for (;;) {
      const now = Date.now();
      const hosts = byHost(await rankedSources(uid));
      const fresh = hosts.filter(([, a]) => hostIsFresh(a, settings.accountsPerProvider, now)).length;
      const need = settings.targetProviders - fresh;
      const next = hosts.filter(([h, a]) => !tried.has(h) && !hostHasNoEvents(a) && !hostIsFresh(a, settings.accountsPerProvider, now));
      if (need <= 0 || next.length === 0) {
        const summary = { trigger, userId: uid, freshProviders: fresh, target: settings.targetProviders, tried: tried.size, ms: Date.now() - started, at: new Date().toISOString() };
        lastCycleByUser.set(uid, summary);
        summaries.push(summary);
        logger.info(`[EventListings] Cycle (${trigger}) user ${uid}: ${fresh}/${settings.targetProviders} providers fresh, tried ${tried.size}, ${summary.ms}ms`);
        break;
      }
      for (const [h] of next.slice(0, need)) { tried.add(h); enqueue({ userId: uid, host: h, reason: trigger }); }
      await drain();
    }
  }
  return summaries;
}

/** Queue one provider to the front, regardless of freshness. */
function refreshProviderNow(userId, host) {
  const added = enqueue({ userId, host, reason: 'manual', force: true }, { front: true });
  drain();
  return added;
}

/**
 * Just-in-time refresh for one game: its carrier's categories on the top
 * `limit` providers that carry them, within `budgetMs`.
 */
async function refreshForEvent({ userId = null, broadcasts = [], limit = 3, budgetMs = 25000, onProgress } = {}) {
  const deadline = Date.now() + budgetMs;
  const settings = await getSettings(userId);
  const re = carrierCategoryRe(broadcasts);
  const hosts = byHost(await rankedSources(userId)).filter(([, a]) => !hostHasNoEvents(a));
  let refreshed = 0;
  let channels = 0;
  let tried = 0;
  for (const [, accounts] of hosts) {
    if (refreshed >= limit || Date.now() > deadline) break;
    tried += 1;
    onProgress?.({ phase: 'refreshing', source: hostOf(accounts[0].url), done: refreshed, of: limit });
    const r = await refreshSource(accounts[0], { categoryRe: re, deadline, siblings: accounts.slice(1, settings.accountsPerProvider) });
    if (r.ok && r.channels > 0) { refreshed += 1; channels += r.channels; }
  }
  return { refreshed, channels, tried };
}

// ─── Status ───────────────────────────────────────────────────────────
async function lastRefreshAt(userId) {
  const { rows } = await postgresService.query(
    "SELECT MAX(event_refresh_at) AS at FROM iptv_sources WHERE type = 'xtream' AND event_refresh_status = 'success' AND ($1::int IS NULL OR user_id = $1)",
    [userId]
  );
  return rows[0]?.at || null;
}

async function status(userId = null) {
  const settings = await getSettings(userId);
  const sources = await rankedSources(userId);
  const now = Date.now();
  const hosts = byHost(sources);
  const freshHosts = hosts.filter(([, a]) => hostIsFresh(a, settings.accountsPerProvider, now));
  const mine = (q) => !userId || q.userId === userId;
  return {
    targetProviders: settings.targetProviders,
    accountsPerProvider: settings.accountsPerProvider,
    paused: settings.paused,
    freshMinutes: FRESH_MS / 60000,
    freshProviders: freshHosts.length,
    freshAccounts: sources.filter((s) => isFresh(s, now)).length,
    gameChannels: freshHosts.reduce((n, [, a]) => n + (a[0]?.event_channel_count || 0), 0),
    providers: hosts.length,
    accounts: sources.length,
    running: Boolean(current && mine(current)) || queue.some(mine),
    current: current && mine(current) ? { host: current.host, reason: current.reason, startedAt: current.startedAt } : null,
    queued: queue.filter(mine).length,
    lastRefreshAt: await lastRefreshAt(userId),
    lastCycle: (userId && lastCycleByUser.get(userId)) || null
  };
}

/** Everything the Game listings panel shows. */
async function details(userId) {
  const settings = await getSettings(userId);
  const now = Date.now();
  const all = await allSources(userId);
  const queuedHosts = queue.filter((q) => q.userId === userId).map((q) => q.host);
  const providers = byHost(all).map(([host, accounts], rank) => {
    const eligible = accounts.filter((a) => !exclusionOf(a, now));
    const inRotation = new Set(eligible.slice(0, settings.accountsPerProvider).map((a) => a.id));
    const best = eligible[0] || accounts[0];
    const fresh = hostIsFresh(eligible, settings.accountsPerProvider, now);
    let state = 'stale';
    if (eligible.length === 0) state = 'unavailable';
    else if (hostHasNoEvents(accounts)) state = 'no_games';
    else if (fresh) state = 'fresh';
    else if (!best.event_refresh_at) state = 'not_yet';
    else if (best.event_refresh_status === 'error') state = 'error';
    else if ((best.event_channel_count || 0) < RICH_MIN && best.event_refresh_status === 'success') state = 'few_games';
    const qi = queuedHosts.indexOf(host);
    return {
      host,
      rank: rank + 1,
      state,
      refreshing: Boolean(current && current.userId === userId && current.host === host),
      queuePosition: qi >= 0 ? qi + 1 : null,
      gameChannels: best?.event_channel_count ?? null,
      lastRefreshAt: eligible.map((a) => a.event_refresh_at).filter(Boolean).sort().pop() || null,
      error: best?.event_refresh_error || null,
      connections: eligible.filter((a) => inRotation.has(a.id)).reduce((n, a) => n + (a.max_connections || 1), 0),
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.nickname || a.username || a.name,
        username: a.username,
        maxConnections: a.max_connections,
        activeConnections: a.active_connections,
        expires: parseInt(a.exp_date, 10) > 0 ? new Date(parseInt(a.exp_date, 10) * 1000).toISOString() : null,
        inRotation: inRotation.has(a.id),
        excluded: exclusionOf(a, now),
        fresh: isFresh(a, now),
        gameChannels: a.event_channel_count,
        status: a.event_refresh_status,
        error: a.event_refresh_error,
        lastRefreshAt: a.event_refresh_at,
        lastFullRefreshAt: a.last_successful_refresh,
        channelCount: a.channel_count
      }))
    };
  });
  // What the next cycle would do: stale providers in rank order, up to the
  // target.
  const freshCount = providers.filter((p) => p.state === 'fresh').length;
  const nextUp = providers
    .filter((p) => ['stale', 'not_yet', 'error', 'few_games'].includes(p.state) && !p.refreshing && !p.queuePosition)
    .slice(0, Math.max(0, settings.targetProviders - freshCount))
    .map((p) => p.host);
  return {
    settings,
    categories: { base: 'Sports & events: ESPN+, PPV, league passes, college, soccer, motorsport…', extra: settings.extraCategories },
    freshMinutes: FRESH_MS / 60000,
    current: current && current.userId === userId ? current : null,
    queue: queue.filter((q) => q.userId === userId),
    nextUp,
    recent: recent.filter((r) => r.userId === userId).slice(0, 10),
    lastCycle: lastCycleByUser.get(userId) || null,
    providers
  };
}

// ─── Category catalog ─────────────────────────────────────────────────
// The live category names the user's providers actually use, for the panel's
// category picker: one get_live_categories call per provider (a DISTINCT over
// the search table took over 60 s), cached for an hour.
const CATALOG_TTL_MS = 60 * 60 * 1000;
const catalogCache = new Map(); // userId -> { at, data }

async function categoryCatalog(userId, { maxProviders = 10 } = {}) {
  const hit = catalogCache.get(userId);
  if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit.data;
  const names = new Map(); // name -> Set(host)
  let asked = 0;
  for (const [host, accounts] of byHost(await rankedSources(userId))) {
    if (asked >= maxProviders) break;
    asked += 1;
    try {
      const cats = await xtreamCall(accounts[0], 'get_live_categories', '', 12000);
      for (const c of cats) {
        const n = String(c?.category_name || '').trim();
        if (!n) continue;
        if (!names.has(n)) names.set(n, new Set());
        names.get(n).add(host);
      }
    } catch (err) {
      logger.info(`[EventListings] categories from ${host}: ${err.message}`);
    }
    await sleep(CALL_GAP_MS);
  }
  const data = {
    providersAsked: asked,
    at: new Date().toISOString(),
    categories: [...names.entries()]
      .map(([name, hosts]) => ({ name, providers: hosts.size, included: EVENT_CATEGORY_RE.test(name) }))
      .sort((a, b) => b.providers - a.providers || a.name.localeCompare(b.name))
  };
  catalogCache.set(userId, { at: Date.now(), data });
  return data;
}

module.exports = {
  categoryCatalog,
  runCycle, refreshForEvent, refreshSource, refreshProviderNow, status, details, getSettings, saveSettings,
  EVENT_CATEGORY_RE, carrierCategoryRe, forAccount, hostOf
};
