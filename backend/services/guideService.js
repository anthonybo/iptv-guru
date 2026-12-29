/**
 * The TV guide (Couch Focus): guide channels the user can actually play, each
 * with its listings and a few feeds to watch.
 *
 * Rows come from epg_guide_channels, which workers/guideLinks.js precomputes
 * on every EPG sync: EPG Share's US cable/premium lineup matched to the user's
 * feeds by tvg-id or name, plus local stations by call letters (named and
 * placed in a state from their feeds' names, "US - ABC 15 PHOENIX AZ (KNXV)").
 * Locals are kept to the user's market.
 *
 * Listings come from epg_guide_programs (migration 065), a small copy the sync
 * worker keeps for guide channels only, 3 hours back to 48 hours ahead, with
 * real timestamptz times. The page loads in chunks: the channel list and the
 * next few hours first (getLineup), later hours as the user moves right
 * (getPrograms), and a channel's feeds only when it is watched (getFeeds).
 */
const postgresService = require('./postgresService');

const DEFAULT_MARKET = { state: 'AZ', city: 'Phoenix' };
const ORDER = ['Locals', 'Sports', 'News', 'Entertainment', 'Movies', 'Kids'];
const darkInkLogo = (icon) => /tmsimg\.com\/assets\/s\d+_ll_/.test(icon || '');

const nickname = (team) => String(team || '').trim().split(/\s+/).pop().toLowerCase();

/**
 * Sports listings get ESPN's game (team logos, score, clock) when both teams'
 * nicknames appear in the listing ("Bruins at Hurricanes" for Boston Bruins at
 * Carolina Hurricanes) and the game starts within 90 minutes of it.
 */
async function attachGames(channels, from, to) {
  const candidates = [];
  for (const c of channels) {
    for (const p of c.programs) {
      const text = `${p.title} ${p.subTitle || ''}`;
      if (/\b(at|vs\.?|v)\b/i.test(text)) candidates.push(p);
    }
  }
  if (!candidates.length) return;
  const { rows: games } = await postgresService.query(`
    SELECT event_id, league_name, home_team, away_team, home_score, away_score, game_clock,
           is_live, status_type, event_start, team_art
      FROM live_events
     WHERE event_start BETWEEN $1::timestamptz - interval '3 hours' AND $2::timestamptz
       AND home_team IS NOT NULL AND away_team IS NOT NULL`, [from.toISOString(), to.toISOString()]);
  for (const p of candidates) {
    const text = `${p.title} ${p.subTitle || ''}`.toLowerCase();
    const g = games.find(x => Math.abs(new Date(x.event_start) - new Date(p.start)) < 90 * 60e3
      && text.includes(nickname(x.home_team)) && text.includes(nickname(x.away_team)));
    if (!g) continue;
    const art = g.team_art || {};
    const side = (name, a, score) => ({ name, abbr: a?.abbr || null, logo: a?.logo || null, color: a?.color || null, score });
    p.game = {
      league: g.league_name,
      away: side(g.away_team, art.away, g.away_score),
      home: side(g.home_team, art.home, g.home_score),
      clock: g.game_clock || null,
      live: !!g.is_live,
      final: /final|full_time|play_complete/i.test(g.status_type || '')
    };
  }
}

/** The user's guide channels (no feeds: those come with getFeeds), numbered. */
async function getChannels(userId, market) {
  const { rows } = await postgresService.query(`
    SELECT epg_source_id, epg_channel_id, name, category, logo, station_id, feed_count
      FROM epg_guide_channels
     WHERE user_id = $1
       AND (category <> 'Locals'
            OR (state = $2 AND ($3::text IS NULL OR places ILIKE '%' || $3 || '%')))`,
    [userId, market.state || null, market.city ? market.city.toUpperCase() : null]);
  const localNum = (c) => parseInt((/\b(\d{1,2})\b/.exec(c.name) || [])[1] || '99', 10);
  const out = rows.map(r => ({
    key: `${r.epg_source_id}|${r.epg_channel_id}`, epgSourceId: r.epg_source_id, epgChannelId: r.epg_channel_id,
    name: r.name, category: r.category, logo: r.logo, logoDarkInk: darkInkLogo(r.logo), stationId: r.station_id,
    feedCount: r.feed_count
  })).sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category)
    || (a.category === 'Locals' ? localNum(a) - localNum(b) : 0)
    || a.name.localeCompare(b.name));
  out.forEach((c, i) => { c.number = i + 1; });
  return out;
}

/** Listings for these channels overlapping [from, to), grouped by channel key. */
async function programsFor(channels, from, to) {
  const programs = {};
  if (!channels.length) return programs;
  const { rows } = await postgresService.query(`
    SELECT source_id, channel_id, title, sub_title, episode, description, categories, icon,
           is_new, is_live, is_premiere, start_time, stop_time
      FROM epg_guide_programs
     WHERE source_id = ANY($1) AND channel_id = ANY($2)
       AND stop_time > $3 AND start_time < $4
     ORDER BY source_id, channel_id, start_time`,
    [[...new Set(channels.map(c => c.epgSourceId))], channels.map(c => c.epgChannelId), from, to]);
  const wanted = new Set(channels.map(c => c.key));
  for (const p of rows) {
    const k = `${p.source_id}|${p.channel_id}`;
    if (!wanted.has(k)) continue;
    (programs[k] = programs[k] || []).push({
      // "Live: CNN News Central" → title "CNN News Central" with isLive.
      title: p.title.replace(/^live\s*:\s*/i, ''), subTitle: p.sub_title, episode: p.episode, description: p.description,
      categories: p.categories || [], icon: p.icon, isNew: !!p.is_new, isLive: !!p.is_live || /^live[:\s]/i.test(p.title),
      isPremiere: !!p.is_premiere, start: p.start_time, stop: p.stop_time
    });
  }
  return programs;
}

async function withGames(channels, programs, from, to) {
  const shaped = channels.filter(c => programs[c.key]).map(c => ({ programs: programs[c.key] }));
  await attachGames(shaped, from, to);
}

/** First load: channels plus listings for [from, to). */
async function getLineup(userId, opts = {}) {
  const now = Date.now();
  const from = opts.from || new Date(now - 60 * 60e3);
  const to = opts.to || new Date(now + 4 * 3600e3);
  const market = opts.market || DEFAULT_MARKET;
  const channels = await getChannels(userId, market);
  const programs = await programsFor(channels, from, to);
  await withGames(channels, programs, from, to);
  const sync = await postgresService.query('SELECT MAX(loaded_at) AS loaded_at FROM epg_source_state');
  return { channels, programs, market, window: { from, to }, guideUpdatedAt: sync.rows[0]?.loaded_at || null };
}

/** Another chunk of listings for the same channels. */
async function getPrograms(userId, { from, to, market = DEFAULT_MARKET }) {
  const channels = await getChannels(userId, market);
  const programs = await programsFor(channels, from, to);
  await withGames(channels, programs, from, to);
  return { programs, window: { from, to } };
}

/** A guide channel's feeds, best first, one per account. */
async function getFeeds(userId, epgSourceId, epgChannelId) {
  const { rows } = await postgresService.query(
    'SELECT feeds FROM epg_guide_channels WHERE user_id = $1 AND epg_source_id = $2 AND epg_channel_id = $3',
    [userId, epgSourceId, epgChannelId]);
  return rows[0]?.feeds || [];
}

module.exports = { getLineup, getPrograms, getFeeds, getChannels, DEFAULT_MARKET };
