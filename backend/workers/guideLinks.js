/**
 * Guide links: which of a user's IPTV feeds carry each guide channel
 * (epg_guide_links, migration 063). Rebuilt from the current accounts on each
 * sync, so the guide lists networks with playable feeds without a hand match.
 *
 * Guide channels are EPG Share's US cable/premium lineup (*.us2) and US local
 * stations (*.us_locals1), US teams' own channels, and the sports channels of
 * the UK, Australia and Mexico (by tvg-id only). Three methods, most certain first:
 *   tvg       the IPTV channel's tvg-id is the EPG channel id
 *   callsign  a local station's call letters appear in the IPTV name
 *             ("ABC 15 KNXV" ↔ KNXV-DT.us_locals1). 3-letter call signs (WGN,
 *             KYW) also need a network word, so "WWE" never becomes a station.
 *   name      normalized names are equal: country prefixes, quality tags,
 *             punctuation dropped; East and West/Pacific feeds kept apart, so a
 *             West feed is never listed with East times.
 *             US teams' channels too, when league and team are both named.
 * Fuzzy matching is deliberately left out: Fox Sports 1 vs 2 and East vs West
 * are exactly what fuzzy scores get wrong.
 */
const { deadHosts } = require('../utils/deadHosts');
const saveYield = require('./saveYield');
const { enabled } = require('../services/guideSources/catalog');

/**
 * The EPG sources the sync keeps current (services/guideSources/catalog.js).
 * Guide channels must link to one of these: a disabled source's channel list stays in
 * epg_channels, and on 2026-10-30 all 1,859 guide channels were linked to "EPG Share 01 -
 * All Sources" (disabled, no longer downloaded), so the guide had no listings at all
 * while "US Cable" had 52k fresh ones for the same channel ids.
 */
const enabledSourceIds = async (db) => (await enabled(db)).map((s) => s.id);
const names = require('./guideNames');
const feedCache = require('./feedCache');
const { write } = require('./guideLinksWrite');

// Also in the lineup: US teams' own channels (NBA-PhoenixSuns.us) and other countries' sports channels.
const LINEUP_RE = '\\.(us2|us_locals1)$|^(NBA|WNBA|NHL|NFL|MLB|MLS|MILB|UFL)-.*\\.us$|\\.(uk|au|mx)$';
const FOREIGN = /\.(uk|au|mx)$/;
// Feeds the guide offers per channel, one per account: when a provider refuses
// (458: account full), its other feeds usually fail the same way.
const FEEDS_PER_CHANNEL = 12;
const MAX_FEEDS = 60;   // per guide channel; 209 accounts carry the same networks
const FEEDS_PER_ACCOUNT = 5; // per guide channel, in epg_guide_account_feeds
const NETWORK_WORD = /\b(abc|cbs|nbc|fox|cw|pbs|mytv|my\s?network|ion|telemundo|univision|unimas|independent)\b/i;

const QUALITY = /\b(uhd|fhd|hd|sd|hevc|h\.?26[45]|4k|8k|1080[pi]?|720p|50fps|60fps|backup|raw|vip|hq|lq)\b/g;

/** "US| DISNEY JUNIOR ᴴᴰ" → { key: 'disneyjunior', west: false } */
function normalize(name) {
  let s = String(name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  s = s.replace(/^[\W_]*(us|usa|u\.s\.a?|united states|am|na)\b[\W_]*/, ' ');
  s = s.replace(/[\W_]+(us|usa)$/, ' ');
  s = s.replace(/[([][^)\]]*[)\]]/g, (m) => (/(west|pacific|pac)/.test(m) ? ' west ' : ' '));
  const west = /\b(west|pacific|pac)\b/.test(s);
  s = s.replace(/\b(west|pacific|pac|east|feed)\b/g, ' ').replace(QUALITY, ' ');
  s = s.replace(/&/g, ' and ').replace(/\+/g, ' plus ');
  // "ReelzChannel HD" / "US| REELZ", "Food Network" / "FOOD": the suffix is optional.
  s = s.replace(/(channel|network)\s*$/, ' ').replace(/\b(channel|network)\b\s*$/, ' ');
  const key = s.replace(/[^a-z0-9]+/g, '');
  return { key, west };
}

const LEAGUE = /\b(nba|wnba|nhl|nfl|mlb|mls|milb|ufl)\b/;
/** "US - NBA TEAMS - PHOENIX SUNS FHD" → { league: 'nba', key: 'phoenixsuns' }. A game ("Suns @ Jazz") keeps both names, so it is no team's. */
function teamOf(name) {
  const s = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const league = (LEAGUE.exec(s) || [])[1] || null;
  if (!league) return null;
  const key = s.replace(/^[\W_]*(us|usa)\b/, ' ').replace(LEAGUE, ' ').replace(/\bteams?\b/g, ' ').replace(QUALITY, ' ').replace(/[^a-z0-9@]+/g, '').replace(/(fc|sc|cf)$/, '');
  return { league, key };
}

const callsignOf = (epgId) => (/^([KW][A-Z]{2,3})(?=[-.]|$)/.exec(epgId) || [])[1] || null;

/**
 * Where the feeds came from before workers/feedCache.js, and still do until migration 091 has run:
 * the channel search. They are read READ_BLOCKS of the table at a time, so the rebuild can
 * stop for an account save between reads. One statement read them all before:
 * a seq scan of the 974 MB heap (3.5M rows) that on 2026-11-03 ran 7+ minutes,
 * 38 of 54 samples waiting on disk reads, while 3,321-channel saves beside it
 * took 13-18 s (2-3 s on a quiet machine).
 *
 * Each read is a TID range scan (ctid between two block numbers): it costs the
 * same 512 KB of sequential reads however the user's rows are spread, and goes
 * in physical order, as the seq scan did. That order decides ties between
 * equal feeds below, so the links come out as before. An index walk (keyset on
 * the primary key, or a few sources at a time) would read a big account's
 * pages in random order and change which equal feed wins: on a test lineup,
 * reading in key order changed 38 of 256 links and all 10 guide rows.
 *
 * Between reads nothing is held: no transaction, no snapshot. A save that
 * moves rows while the rebuild waits can make it read a row twice (kept once,
 * the newer copy) or miss one; buildLinksIfChanged then records the build as
 * needing a redo.
 */
const READ_BLOCKS = 64;     // 512 KB: ~0.75 s cold on 2026-11-03 with the laptop swapping (256 blocks: 2.8-3.2 s)
const DETAIL_ROWS = 100;    // feeds per lookup of what the player needs: 1.2 s then (1,000: 11.9 s)
const LINK_FILTER = `(tvg_id ~ $2
             OR name ~* '^[^a-z0-9]*(us|usa)([^a-z]|$)'
             OR name ~* '(^|[^a-z])(w?nba|nhl|nfl|mlb|mls|milb|ufl)([^a-z]|$)'
             OR group_title ~* '(^|[^a-z])(us|usa|united states|locals?)([^a-z]|$)')`;

async function readFeeds(db, userId, { pause, readBlocks }) {
  const blocks = async () => (await db.query(
    `SELECT (pg_relation_size('iptv_channels_search') / current_setting('block_size')::int)::int AS n`)).rows[0].n;
  const feeds = [];
  const seen = new Map();   // "src|chan" → index in feeds
  let end = await blocks();
  for (let from = 0; from < end;) {
    if (from > 0) await pause();
    const to = from + readBlocks;
    const { rows } = await db.query(
      `SELECT source_id, channel_id, name, tvg_id FROM iptv_channels_search
        WHERE ctid >= $3::tid AND ctid < $4::tid
          AND user_id = $1
          AND ${LINK_FILTER}`,
      [userId, LINEUP_RE, `(${from},0)`, `(${to},0)`]);
    for (const r of rows) {
      const k = `${r.source_id}|${r.channel_id}`;
      if (seen.has(k)) feeds[seen.get(k)] = r;
      else { seen.set(k, feeds.length); feeds.push(r); }
    }
    from = to;
    if (from >= end) end = await blocks();   // saves meanwhile may have grown it
  }
  return feeds;
}

/**
 * Rebuild one user's links. Returns counts by method.
 * pause: awaited between reads and before writing (saveYield.channelGate).
 * cached: read only the accounts that changed (feedCache.js); by itself once its table is there.
 * @param {import('pg').Client} db
 */
async function buildLinks(db, userId, { sourceIds, pause = async () => {}, readBlocks = READ_BLOCKS, cached = null } = {}) {
  const enabled = sourceIds || await enabledSourceIds(db);
  const epg = (await db.query(
    `SELECT id, source_id, name FROM epg_channels WHERE id ~ $1 AND source_id = ANY($2)`, [LINEUP_RE, enabled])).rows
    .filter((c) => !FOREIGN.test(c.id) || names.categoryOf(c.name) === 'Sports');
  if (epg.length === 0) return { tvg: 0, callsign: 0, name: 0, channels: 0 };

  // First match wins below, so the order decides which station a call sign
  // means (187 call signs have two stations: KATU-DT and KATU-DT2). Unsorted,
  // that was the heap order of epg_channels, which every reload of US Locals
  // reshuffles: the linked set changed, so the next sync reloaded US Locals
  // again (563,576 programmes, 3-15 min, every cycle on 2026-11-02 with an
  // unchanged file), which reshuffled it again. Main station (-DT) first,
  // then by id.
  const mainStation = (id) => (/^[KW][A-Z]{2,3}-DT\./.test(id) ? 0 : 1);
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  epg.sort((a, b) => mainStation(a.id) - mainStation(b.id) || cmp(a.id, b.id) || cmp(a.source_id, b.source_id));

  const byId = new Map();
  const byName = new Map();
  const byCall = new Map();
  const byTeam = new Map();
  for (const c of epg) {
    if (!byId.has(c.id)) byId.set(c.id, c);
    if (c.id.endsWith('.us_locals1')) {
      const call = callsignOf(c.id);
      if (call && !byCall.has(call)) byCall.set(call, c);
    } else if (c.id.endsWith('.us')) {
      const t = teamOf(c.name);
      if (t) byTeam.set(`${t.league}|${t.key}`, c);
    } else if (!FOREIGN.test(c.id)) { // another country's by its id only: its ESPN is not the US one
      const n = normalize(c.name);
      const k = `${n.key}|${n.west ? 'w' : 'e'}`;
      if (n.key.length >= 3 && !byName.has(k)) byName.set(k, c);
    }
  }

  // US-looking IPTV channels, plus any whose tvg-id already names a lineup channel.
  const useCache = cached ?? Boolean((await db.query("SELECT to_regclass('epg_guide_feed_cache') AS cache")).rows[0]?.cache);
  const read = useCache ? await feedCache.readFeeds(db, userId, { filter: LINK_FILTER, lineup: LINEUP_RE, pause })
    : { feeds: await readFeeds(db, userId, { pause, readBlocks }) };
  const iptv = read.feeds;

  const links = new Map();   // "src|chan" of the epg channel → [{...}]
  const counts = { tvg: 0, callsign: 0, name: 0 };
  const add = (c, f, method, score) => {
    const k = `${c.source_id}|${c.id}`;
    if (!links.has(k)) links.set(k, new Map());
    const feeds = links.get(k);
    const fk = `${f.source_id}|${f.channel_id}`;
    if (feeds.has(fk) && feeds.get(fk).score >= score) return;
    if (!feeds.has(fk)) counts[method]++;
    feeds.set(fk, { epg: c, feed: f, method, score });
  };

  for (const f of iptv) {
    if (f.tvg_id && byId.has(f.tvg_id)) { add(byId.get(f.tvg_id), f, 'tvg', 3); continue; }
    const t = teamOf(f.name);
    const team = t && byTeam.get(`${t.league}|${t.key}`);
    if (team) { add(team, f, 'name', 1); continue; }
    const calls = f.name.match(/\b[KW][A-Z]{2,3}\b/g);
    if (calls) {
      const hit = calls.map(x => byCall.get(x)).find(Boolean);
      const call = hit && callsignOf(hit.id);
      if (hit && (call.length === 4 || NETWORK_WORD.test(f.name))) { add(hit, f, 'callsign', 2); continue; }
    }
    const n = normalize(f.name);
    const c = byName.get(`${n.key}|${n.west ? 'w' : 'e'}`);
    if (c) add(c, f, 'name', 1);
  }

  // Healthier accounts first: last refresh worked, fewer failures.
  const health = new Map((await db.query(
    `SELECT id, last_refresh_status, COALESCE(failure_count, 0) AS failures FROM iptv_sources WHERE user_id = $1`, [userId]))
    .rows.map(r => [r.id, (r.last_refresh_status === 'success' ? 0 : r.last_refresh_status === 'rate_limited' ? 2 : 1) * 1000 + r.failures]));
  const hosts = new Map((await db.query('SELECT id, url FROM iptv_sources WHERE user_id = $1', [userId])).rows
    .map(r => { try { return [r.id, new URL(r.url).hostname]; } catch (_) { return [r.id, r.url]; } }));
  const rank = (l) => health.has(l.feed.source_id) ? health.get(l.feed.source_id) : 5000;
  // Accounts on a host that no longer resolves are never offered as feeds:
  // each one costs the player a 13-20 s timeout before it moves on
  // (teck-tv.com went to clientHold on 2026-10-23, taking 12 accounts with it).
  const dead = await deadHosts([...new Set(hosts.values())]);
  if (dead.size) console.log(`[guideLinks] skipping feeds on hosts that don't resolve: ${[...dead].join(', ')}`);

  const rows = [];
  const guide = [];
  const carried = new Map(); // account -> { channel key: [ids, best first] }, for TV lists limited to some accounts
  for (const feeds of links.values()) {
    const sorted = [...feeds.values()].sort((a, b) => b.score - a.score || rank(a) - rank(b));
    sorted.slice(0, MAX_FEEDS).forEach(l => rows.push(l));
    const channel = `${sorted[0].epg.source_id}|${sorted[0].epg.id}`;
    for (const { feed } of sorted) {
      if (!carried.has(feed.source_id)) carried.set(feed.source_id, {});
      const ids = (carried.get(feed.source_id)[channel] ||= []);
      if (ids.length < FEEDS_PER_ACCOUNT) ids.push(feed.channel_id);
    }
    // One feed per account, and different providers before a second account
    // on the same provider (several accounts on one server fail together).
    const top = [];
    const usedSource = new Set();
    const usedHost = new Set();
    for (const pass of [0, 1]) {
      for (const l of sorted) {
        if (top.length >= FEEDS_PER_CHANNEL) break;
        if (usedSource.has(l.feed.source_id)) continue;
        const h = hosts.get(l.feed.source_id) || l.feed.source_id;
        if (dead.has(h)) continue;
        if (pass === 0 && usedHost.has(h)) continue;
        usedSource.add(l.feed.source_id);
        usedHost.add(h);
        top.push(l);
      }
    }
    guide.push({ epg: sorted[0].epg, all: sorted, top });
  }

  // The guide's rows (epg_guide_channels): name, category, a local's state and
  // the best feeds with what the player needs to start them.
  const icons = new Map((await db.query(
    `SELECT id, source_id, icon FROM epg_channels WHERE id = ANY($1)`, [guide.map(g => g.epg.id)])).rows
    .map(r => [`${r.source_id}|${r.id}`, r.icon]));
  const wanted = guide.flatMap(g => g.top.map(l => l.feed));
  // ~20k primary-key lookups, in parts too: as one statement they would have
  // taken ~4 min on 2026-11-03 (11.9 s per 1,000, mostly buffer hits on a
  // swapping laptop).
  const details = useCache ? await feedCache.details(db, userId, wanted, { readAt: read.readAt, pause }) : new Map();
  for (let i = 0; !useCache && i < wanted.length; i += DETAIL_ROWS) {
    await pause();
    const part = wanted.slice(i, i + DETAIL_ROWS);
    const { rows: found } = await db.query(
      `SELECT s.source_id, s.channel_id, s.name, s.stream_url, s.logo_url, src.type, src.name AS source_name
         FROM unnest($1::int[], $2::text[]) AS w(source_id, channel_id)
         JOIN iptv_channels_search s ON s.source_id = w.source_id AND s.channel_id = w.channel_id
         JOIN iptv_sources src ON src.id = s.source_id`,
      [part.map(f => f.source_id), part.map(f => f.channel_id)]);
    for (const r of found) details.set(`${r.source_id}|${r.channel_id}`, r);
  }
  const guideRows = guide.map(({ epg, all, top }) => {
    const icon = icons.get(`${epg.source_id}|${epg.id}`) || null;
    const local = epg.id.endsWith('.us_locals1');
    const info = local ? names.localInfo(epg.id.split(/[-.]/)[0], all.map(l => l.feed.name)) : null;
    const name = local ? info.name : names.displayName(epg.name) + (FOREIGN.test(epg.id) ? ` (${epg.id.slice(-2).toUpperCase()})` : '');
    const feeds = top.map(l => details.get(`${l.feed.source_id}|${l.feed.channel_id}`)).filter(Boolean).map(d => ({
      id: d.channel_id, sourceId: d.source_id, name: d.name, url: d.stream_url, logo: d.logo_url,
      sourceType: d.type, sourceName: d.source_name
    }));
    return {
      epg_source_id: epg.source_id, epg_channel_id: epg.id, name,
      category: local ? 'Locals' : names.categoryOf(name), state: info ? info.state : null,
      places: info ? info.places : null,
      logo: icon || (feeds[0] && feeds[0].logo) || null, station_id: names.stationId(icon),
      feed_count: all.length, feeds: JSON.stringify(feeds)
    };
  });
  // The write is one transaction (the guide reads epg_guide_channels), so it
  // can't stop part way; it starts once no save is running.
  await pause();
  const hasCarried = (await db.query("SELECT to_regclass('epg_guide_account_feeds') AS t")).rows[0]?.t; // migration 087
  await write(db, userId, { links: rows, guide: guideRows, carried: hasCarried ? carried : null });
  return { ...counts, channels: links.size, candidates: iptv.length, guideRows: guideRows.length, reread: read.reread };
}

/**
 * What buildLinks reads, as one string: the user's accounts (a save sets
 * last_successful_refresh and channel_count; health decides feed order) and the
 * lineup's EPG channels. When it matches the last build, the rebuild (reading
 * ~700k feeds, rewriting ~190k links: 4-40 min under load on 2026-11-02) is
 * skipped. LOGIC_VERSION: bump when buildLinks' rules change.
 */
const LOGIC_VERSION = 4;
const REBUILD_AFTER_MS = 6 * 3600e3;   // dead hosts and renamed event channels aren't in the inputs

async function linkInputs(db, userId, enabled) {
  const accounts = (await db.query(
    `SELECT md5(COALESCE(string_agg(concat_ws(':', id, channel_count, last_successful_refresh, last_refresh_status,
                                            failure_count, url), ',' ORDER BY id), '')) AS h
       FROM iptv_sources WHERE user_id = $1`, [userId])).rows[0].h;
  const lineup = (await db.query(
    `SELECT md5(COALESCE(string_agg(source_id || '|' || id || '|' || COALESCE(name, ''), ',' ORDER BY source_id, id), '')) AS h
       FROM epg_channels WHERE id ~ $1 AND source_id = ANY($2)`, [LINEUP_RE, enabled])).rows[0].h;
  // Accounts saved but not yet in the channel search (saveYield.searchQueue).
  // A build that read while some were queued is missing their channels; when
  // the queue empties this part changes, so the next sync builds again. Left
  // out while nothing is queued, so the inputs read as they did before it.
  const q = await saveYield.searchQueue(db, userId);
  const queued = q && q.count > 0 ? `:queued ${q.count} ${new Date(q.last).toISOString()}` : '';
  return `v${LOGIC_VERSION}:${accounts}:${lineup}${queued}`; // which sources are on is in the lineup, as far as it matters
}

/**
 * buildLinks, unless nothing it reads has changed since the last build (and
 * that was under REBUILD_AFTER_MS ago). Returns { skipped: true } or buildLinks'
 * result, with `paused` (ms waited for saves and the search queue). `build` is
 * for tests.
 *
 * gate (saveYield.channelGate): waited on before reading, so a rebuild doesn't
 * read accounts that are being saved or are still queued for the channel
 * search, then between buildLinks' reads. If it paused once reading had
 * started, rows may have moved under the build; the recorded inputs then can't
 * match, so the next sync builds again.
 */
async function buildLinksIfChanged(db, userId, { force = false, build = buildLinks, now = Date.now(), gate = null } = {}) {
  await db.query(`CREATE TABLE IF NOT EXISTS epg_guide_link_state (
      user_id integer PRIMARY KEY, inputs text NOT NULL, built_at timestamptz NOT NULL DEFAULT NOW())`);
  const enabled = await enabledSourceIds(db);
  let inputs = await linkInputs(db, userId, enabled);
  const prev = (await db.query('SELECT inputs, built_at FROM epg_guide_link_state WHERE user_id = $1', [userId])).rows[0];
  if (!force && prev && prev.inputs === inputs && now - new Date(prev.built_at).getTime() < REBUILD_AFTER_MS) {
    return { skipped: true };
  }
  let pause = async () => {};
  let pausesBeforeRead = 0;
  if (gate) {
    // What is read is what was waited for: read the inputs again after a wait.
    if (await gate.wait() > 0) inputs = await linkInputs(db, userId, enabled);
    pausesBeforeRead = gate.stats.pauses;
    pause = gate.wait;
  }
  const result = await build(db, userId, { sourceIds: enabled, pause });
  const movedUnder = gate && gate.stats.pauses > pausesBeforeRead;
  await db.query(
    `INSERT INTO epg_guide_link_state (user_id, inputs, built_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))
     ON CONFLICT (user_id) DO UPDATE SET inputs = EXCLUDED.inputs, built_at = EXCLUDED.built_at`,
    [userId, movedUnder ? `${inputs}:redo` : inputs, now]);
  return { ...result, paused: gate ? { saves: gate.stats.savesMs, queue: gate.stats.queueMs, redo: Boolean(movedUnder) } : null };
}

module.exports = { buildLinks, buildLinksIfChanged, linkInputs, readFeeds, normalize, teamOf, callsignOf, enabledSourceIds };
