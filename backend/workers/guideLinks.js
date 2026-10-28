/**
 * Guide links: which of a user's IPTV feeds carry each guide channel
 * (epg_guide_links, migration 063). Rebuilt from the current accounts on each
 * sync, so the guide lists networks with playable feeds without a hand match.
 *
 * Guide channels are EPG Share's US cable/premium lineup (*.us2) and US local
 * stations (*.us_locals1). Three methods, most certain first:
 *   tvg       the IPTV channel's tvg-id is the EPG channel id
 *   callsign  a local station's call letters appear in the IPTV name
 *             ("ABC 15 KNXV" ↔ KNXV-DT.us_locals1). 3-letter call signs (WGN,
 *             KYW) also need a network word, so "WWE" never becomes a station.
 *   name      normalized names are equal: country prefixes, quality tags,
 *             punctuation dropped; East and West/Pacific feeds kept apart, so a
 *             West feed is never listed with East times.
 * Fuzzy matching is deliberately left out: Fox Sports 1 vs 2 and East vs West
 * are exactly what fuzzy scores get wrong.
 */
const dns = require('dns').promises;
const names = require('./guideNames');

const LINEUP_RE = '\\.(us2|us_locals1)$';
// Feeds the guide offers per channel, one per account: when a provider refuses
// (458: account full), its other feeds usually fail the same way.
const FEEDS_PER_CHANNEL = 12;
const MAX_FEEDS = 60;   // per guide channel; 209 accounts carry the same networks
const NETWORK_WORD = /\b(abc|cbs|nbc|fox|cw|pbs|mytv|my\s?network|ion|telemundo|univision|unimas|independent)\b/i;

const QUALITY = /\b(uhd|fhd|hd|sd|hevc|h\.?26[45]|4k|8k|1080[pi]?|720p|50fps|60fps|backup|raw|vip|hq|lq)\b/g;

/** "US| DISNEY JUNIOR ᴴᴰ" → { key: 'disneyjunior', west: false } */
/** Hosts that don't resolve (NXDOMAIN or no answer within 4 s). A lookup that
 *  fails for any other reason keeps the host, so a DNS hiccup never empties the guide. */
async function deadHosts(list) {
  const dead = new Set();
  await Promise.all(list.map(async (h) => {
    if (!h || /^\d+\.\d+\.\d+\.\d+$/.test(h)) return;
    try {
      await Promise.race([dns.lookup(h), new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), 4000))]);
    } catch (e) {
      if (e.code === 'ENOTFOUND') dead.add(h);
    }
  }));
  return dead;
}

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

const callsignOf = (epgId) => (/^([KW][A-Z]{2,3})(?=[-.]|$)/.exec(epgId) || [])[1] || null;

/**
 * Rebuild one user's links. Returns counts by method.
 * @param {import('pg').Client} db
 */
async function buildLinks(db, userId) {
  const epg = (await db.query(
    `SELECT id, source_id, name FROM epg_channels WHERE id ~ $1`, [LINEUP_RE])).rows;
  if (epg.length === 0) return { tvg: 0, callsign: 0, name: 0, channels: 0 };

  const byId = new Map();
  const byName = new Map();
  const byCall = new Map();
  for (const c of epg) {
    if (!byId.has(c.id)) byId.set(c.id, c);
    if (c.id.endsWith('.us_locals1')) {
      const call = callsignOf(c.id);
      if (call && !byCall.has(call)) byCall.set(call, c);
    } else {
      const n = normalize(c.name);
      const k = `${n.key}|${n.west ? 'w' : 'e'}`;
      if (n.key.length >= 3 && !byName.has(k)) byName.set(k, c);
    }
  }

  // US-looking IPTV channels, plus any whose tvg-id already names a lineup channel.
  const iptv = (await db.query(
    `SELECT source_id, channel_id, name, tvg_id FROM iptv_channels_search
      WHERE user_id = $1
        AND (tvg_id ~ $2
             OR name ~* '^[^a-z0-9]*(us|usa)([^a-z]|$)'
             OR group_title ~* '(^|[^a-z])(us|usa|united states|locals?)([^a-z]|$)')`,
    [userId, LINEUP_RE])).rows;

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
  for (const feeds of links.values()) {
    const sorted = [...feeds.values()].sort((a, b) => b.score - a.score || rank(a) - rank(b));
    sorted.slice(0, MAX_FEEDS).forEach(l => rows.push(l));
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
  const details = new Map((await db.query(
    `SELECT s.source_id, s.channel_id, s.name, s.stream_url, s.logo_url, src.type, src.name AS source_name
       FROM unnest($1::int[], $2::text[]) AS w(source_id, channel_id)
       JOIN iptv_channels_search s ON s.source_id = w.source_id AND s.channel_id = w.channel_id
       JOIN iptv_sources src ON src.id = s.source_id`,
    [wanted.map(f => f.source_id), wanted.map(f => f.channel_id)])).rows.map(r => [`${r.source_id}|${r.channel_id}`, r]));
  const guideRows = guide.map(({ epg, all, top }) => {
    const icon = icons.get(`${epg.source_id}|${epg.id}`) || null;
    const local = epg.id.endsWith('.us_locals1');
    const info = local ? names.localInfo(epg.id.split(/[-.]/)[0], all.map(l => l.feed.name)) : null;
    const name = local ? info.name : names.displayName(epg.name);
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
  await db.query('BEGIN');
  try {
    await db.query('DELETE FROM epg_guide_links WHERE user_id = $1', [userId]);
    for (let i = 0; i < rows.length; i += 5000) {
      const part = rows.slice(i, i + 5000);
      await db.query(
        `INSERT INTO epg_guide_links (user_id, epg_source_id, epg_channel_id, iptv_source_id, iptv_channel_id, method, score)
         SELECT $1, * FROM unnest($2::text[], $3::text[], $4::int[], $5::text[], $6::text[], $7::real[])
         ON CONFLICT DO NOTHING`,
        [userId, part.map(l => l.epg.source_id), part.map(l => l.epg.id), part.map(l => l.feed.source_id),
          part.map(l => l.feed.channel_id), part.map(l => l.method), part.map(l => l.score)]);
    }
    await db.query('DELETE FROM epg_guide_channels WHERE user_id = $1', [userId]);
    const cols = ['epg_source_id', 'epg_channel_id', 'name', 'category', 'state', 'places', 'logo', 'station_id', 'feed_count', 'feeds'];
    const types = ['text', 'text', 'text', 'text', 'text', 'text', 'text', 'text', 'int', 'jsonb'];
    await db.query(
      `INSERT INTO epg_guide_channels (user_id, ${cols.join(', ')})
       SELECT $1, * FROM unnest(${cols.map((_, i) => `$${i + 2}::${types[i]}[]`).join(', ')})`,
      [userId, ...cols.map(c => guideRows.map(r => r[c]))]);
    await db.query('COMMIT');
  } catch (err) {
    await db.query('ROLLBACK').catch(() => {});
    throw err;
  }
  return { ...counts, channels: links.size, candidates: iptv.length, guideRows: guideRows.length };
}

module.exports = { buildLinks, normalize, callsignOf };
