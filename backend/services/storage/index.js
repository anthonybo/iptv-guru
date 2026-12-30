/** What IPTV Guru keeps, where, and how big it is: the Storage page. Measured, never estimated. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const pg = require('../postgresService');
const logger = require('../../config/logger');
const { CACHE_DIR } = require('../../config/constants');
const tvServer = require('../tvServer');
const leftovers = require('./leftovers');

const ROOT = path.join(__dirname, '../../..');
const FILES_FOR = 10 * 60e3; // counting tens of thousands of files is slow, and they hardly change
const DB_FOR = 60e3;

const fail = (message, status) => Object.assign(new Error(message), { status });
const sum = (list, key = 'bytes') => list.reduce((n, x) => n + (x[key] || 0), 0);

/** The page names every account's server, so it is for whoever this app belongs to: the first login with accounts. */
async function mustOwn(userId) {
  const { rows: [first] } = await pg.query('SELECT min(user_id) AS id FROM iptv_sources');
  if (first.id !== null && first.id !== userId) throw fail('Only the owner of this IPTV Guru can see what it stores', 403);
}

// Every table that isn't one per account or guide, by what it is for. The rest goes under "Everything else".
const TABLES = {
  search: { 'Search index of every channel': ['iptv_channels_search', 'channel_search_pending'], 'Channel names': ['iptv_channel_names'], 'Channel categories': ['iptv_source_categories'] },
  vod: {
    'Movie links': ['movie_streams'], 'Series links': ['series_sources', 'episode_streams'], 'Movie details': ['movies'], 'Series details': ['series', 'episodes'],
    'Movie catalogue': ['vod_catalog_movies', 'vod_catalog_meta', 'vod_categories', 'vod_service_titles', 'vod_home_cache'], 'Series catalogue': ['vod_catalog_series']
  },
  guide: {
    'Your Guide’s own listings': ['epg_guide_programs', 'epg_airing_now'], 'Names of guide channels': ['epg_channels'],
    'Matching guides to your channels': ['epg_guide_links', 'epg_guide_feed_cache', 'epg_guide_account_feeds', 'epg_guide_channels']
  }
};

const hostOf = (url) => { try { return new URL(/^https?:/i.test(url) ? url : `http://${url}`).hostname; } catch { return 'No address'; } };

/** Accounts by the server they are on, biggest first. */
function byServer(accounts, leftover) {
  const servers = new Map();
  let gone = null;
  for (const a of accounts) {
    const free = leftover.get(a.table) || 0;
    if (!a.exists) { gone ||= { name: 'Accounts you removed', bytes: 0, accounts: 0, channels: 0, freeable: 0 }; gone.bytes += a.bytes; gone.accounts += 1; gone.freeable += free; continue; }
    const host = hostOf(a.url);
    if (!servers.has(host)) servers.set(host, { name: host, bytes: 0, accounts: 0, channels: 0, freeable: 0 });
    const s = servers.get(host);
    s.bytes += a.bytes; s.accounts += 1; s.channels += Math.max(0, a.channels); s.freeable += free;
  }
  return [...servers.values(), ...(gone ? [gone] : [])];
}

async function measureDatabase() {
  const accounts = await leftovers.accountTables(pg);
  const guides = await leftovers.guideTables(pg);
  const found = await leftovers.find(pg, { accounts, guides });
  const leftover = new Map(found.map((f) => [f.table, f.bytes]));
  const { rows: tables } = await pg.query("SELECT relname, pg_total_relation_size(oid)::float8 AS bytes FROM pg_class WHERE relkind = 'r' AND NOT relispartition AND relnamespace = 'public'::regnamespace");
  const sizeOf = new Map(tables.map((t) => [t.relname, t.bytes]));
  const parts = (kind) => Object.entries(TABLES[kind]).map(([name, list]) => ({ name, bytes: list.reduce((n, t) => n + (sizeOf.get(t) || 0), 0) }));
  const { rows: [db] } = await pg.query('SELECT pg_database_size(current_database())::float8 AS bytes');
  const optional = (sql) => pg.query(sql).then((r) => r.rows[0], () => null); // needs rights this login may not have
  const others = await optional("SELECT count(*)::int AS count, COALESCE(sum(pg_database_size(oid)), 0)::float8 AS bytes FROM pg_database WHERE NOT datistemplate AND datname NOT IN (current_database(), 'postgres') AND has_database_privilege(oid, 'CONNECT')");
  const at = await optional("SELECT current_setting('data_directory') AS path");
  const guideName = (g) => (/^bundled_/.test(g.id) ? 'A guide that came with an account' : g.name || 'A guide no longer listed');
  return {
    bytes: db.bytes, path: at?.path || null, others,
    kinds: [
      { id: 'channels', name: 'Live channels', kids: byServer(accounts, leftover) },
      { id: 'vod', name: 'Movies and series', kids: parts('vod') },
      { id: 'search', name: 'Channel search', kids: parts('search') },
      { id: 'guide', name: 'TV guide', kids: [...guides.map((g) => ({ name: guideName(g), bytes: g.bytes, freeable: leftover.get(g.table) || 0 })), ...parts('guide')] }
    ],
    found
  };
}

/** Bytes per folder, through `du` at low priority: it counts what is taken on the disk. */
const du = (paths) => new Promise((resolve) => {
  execFile('nice', ['-n', '15', 'du', '-sk', ...paths], { timeout: 60e3 }, (_err, out) => { // it complains about a missing one, and still counts the rest
    const got = new Map(String(out).split('\n').filter(Boolean).map((l) => { const [kb, p] = l.split('\t'); return [p, Number(kb) * 1024]; }));
    resolve(paths.map((p) => got.get(p) || 0));
  });
});

async function measureFiles() {
  const at = (p) => path.join(ROOT, p);
  // One call each: in one, a folder inside another would be counted once only.
  const [all, cache, sync, logs, data, git] = (await Promise.all(['', 'backend/cache', 'backend/cache/sync', 'backend/logs', 'backend/data', '.git'].map((p) => du([path.normalize(at(p)).replace(/\/$/, '')])))).map(([n]) => n);
  return [
    { name: 'The program itself', bytes: Math.max(0, all - cache - logs - data - git) }, { name: 'Downloaded guides', bytes: sync },
    { name: 'Channel lists kept for a while', bytes: Math.max(0, cache - sync) }, { name: 'History of the code', bytes: git },
    { name: 'Logs', bytes: logs }, { name: 'Old backups', bytes: data }
  ];
}

// The first count after a restart took 16 s (2026-12-30, nothing in memory yet), so nobody waits for one
// when there are older numbers: those are shown, also after a restart, and counted again meanwhile.
const LAST = path.join(CACHE_DIR, `storage-${process.env.POSTGRES_DB || 'iptvguru'}.json`);
let kept = null; // { key: { at, value } }
const counting = {};
function recount(key, work) {
  counting[key] ||= work().then((value) => {
    kept[key] = { at: Date.now(), value };
    fs.promises.writeFile(LAST, JSON.stringify(kept)).catch((err) => logger.warn(`[storage] not kept: ${err.message}`));
    return value;
  }).finally(() => { delete counting[key]; });
  return counting[key];
}
function remember(key, ms, work) {
  if (!kept) { try { kept = JSON.parse(fs.readFileSync(LAST, 'utf8')); } catch { kept = {}; } }
  const old = kept[key];
  if (old && Date.now() - old.at < ms) return old.value;
  const fresh = recount(key, work);
  if (!old) return fresh;
  fresh.catch((err) => logger.warn(`[storage] ${key}: ${err.message}`));
  return old.value;
}

async function view(userId) {
  await mustOwn(userId);
  const [db, files, disk, auto, { rows: history }] = await Promise.all([
    remember('db', DB_FOR, measureDatabase), remember('files', FILES_FOR, measureFiles), fs.promises.statfs(ROOT), leftovers.isAuto(pg),
    pg.query('SELECT cleaned_at AS at, by_hand AS "byHand", freed::float8 AS freed, removed FROM storage_cleanups ORDER BY id DESC LIMIT 5')
  ]);
  const rest = Math.max(0, db.bytes - sum(db.kinds.flatMap((k) => k.kids)));
  const kinds = [...db.kinds.map((k) => ({ ...k, in: 'database' })), { id: 'files', name: 'App files and the rest', in: 'folder', kids: [...files, { name: 'Sports, activity and settings', bytes: rest, in: 'database' }] }]
    .map((k) => { const kids = k.kids.filter((c) => c.bytes > 0).sort((a, b) => b.bytes - a.bytes); return { ...k, kids, bytes: sum(kids), freeable: sum(kids, 'freeable') }; });
  const clean = {};
  for (const f of db.found) { clean[f.kind] ||= { count: 0, bytes: 0 }; clean[f.kind].count += 1; clean[f.kind].bytes += f.bytes; }
  const home = os.homedir();
  const short = (p) => (p && p.startsWith(home) ? `~${p.slice(home.length)}` : p);
  return {
    computer: os.hostname().replace(/\.local$/, ''), bytes: sum(kinds), kinds, disk: { bytes: disk.blocks * disk.bsize, free: disk.bavail * disk.bsize },
    database: { bytes: db.bytes, path: short(db.path), others: db.others }, folder: { bytes: sum(files), path: short(ROOT) },
    clean: { bytes: sum(db.found), kinds: clean, auto, history, job },
    counting: Boolean(counting.db || counting.files)
  };
}

let job = null; // { done, total } while cleaning up, then { freed, busy } or { error }
async function clean(userId) {
  await mustOwn(userId);
  if (job?.total !== undefined && !job.ended) throw fail('It is being cleaned up already', 409);
  const mine = { done: 0, total: 0 };
  job = mine;
  leftovers.clean(pg, pg.transaction, { byHand: true, onProgress: (done, total) => Object.assign(mine, { done, total }), log: (m) => logger.info(`[storage] ${m}`) })
    .then(async (r) => { await counting.db?.catch(() => {}); await recount('db', measureDatabase); return r; }) // then the page shows what is left
    .then((r) => { job = { ended: Date.now(), freed: r.freed, busy: r.busy }; logger.info(`[storage] gave back ${Math.round(r.freed / 1e6)} MB`); })
    .catch((err) => { job = { ended: Date.now(), error: 'It could not be cleaned up. Nothing in use was touched' }; logger.error(`[storage] ${err.message}`); });
}
async function progress(userId) { await mustOwn(userId); return { job }; }

async function setAuto(userId, on) {
  await mustOwn(userId);
  await pg.query('INSERT INTO storage_settings (id, auto_clean) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET auto_clean = $1', [on === true]);
}

/** The other computer, when there is one: slower to ask, so on its own. */
const elsewhere = async (userId) => { await mustOwn(userId); return remember('tv', DB_FOR, () => tvServer.space(userId)); };

module.exports = { view, clean, progress, setAuto, elsewhere, forget: () => { kept = {}; fs.rmSync(LAST, { force: true }); } };
