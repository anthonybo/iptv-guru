/**
 * The dashboard: view() is the state of everything, kept for a minute; now() is what is happening
 * this moment, cheap enough to ask every few seconds; accounts() is every account, for the views that show them.
 */
const pg = require('../postgresService');
const logger = require('../../config/logger');
const metricsService = require('../metricsService');
const guideSources = require('../guideSources');
const epgSyncService = require('../epgSyncService');
const sourceRefreshJobs = require('../sourceRefreshJobs');
const storage = require('../storage');
const accounts = require('./accounts');

const KEEP_MS = 60e3;
const BUSY_KEEP_MS = 5 * 60e3; // a week of samples changes little in a minute
const OVER = 'FINAL|FULL_TIME|PLAY_COMPLETE|POSTPONED|CANCEL|SUSPEND'; // as in routes/liveEvents/events.js
const kept = new Map();

/** One reading at a time per key, kept for a while; pages opened together share it. */
function keep(key, ms, work) {
  const had = kept.get(key);
  if (had && Date.now() - had.at < ms) return had.value;
  const value = work();
  kept.set(key, { at: Date.now(), value });
  value.catch(() => { if (kept.get(key)?.value === value) kept.delete(key); });
  return value;
}

/** A part that can't be read leaves its place empty; the rest of the page still comes. */
const part = (name, work) => work().catch((err) => { if (!err.status) logger.error(`[dashboard] ${name}: ${err.message}`); return null; });

/** Games from 10 hours back to 16 ahead. One game from two listings is one row, with the art either has. */
async function games() {
  const { rows } = await pg.query(`
    SELECT d.*, COALESCE(d.team_art, (SELECT o.team_art FROM live_events o WHERE o.canonical_id = d.canonical_id AND o.team_art IS NOT NULL LIMIT 1)) AS art
      FROM (SELECT DISTINCT ON (COALESCE(canonical_id, event_id)) canonical_id, event_id, event_name, sport_type, league_name, home_team, away_team, event_start, home_score, away_score,
                   game_status, game_clock, broadcasts, team_art, COALESCE(status_type ~ '${OVER}', false) AS over, (is_live AND event_end >= now() - interval '30 minutes' AND COALESCE(status_type !~ '${OVER}', true)) AS live
              FROM live_events WHERE event_start BETWEEN now() - interval '10 hours' AND now() + interval '16 hours'
             ORDER BY COALESCE(canonical_id, event_id), is_live DESC, COALESCE(array_length(broadcasts, 1), 0) DESC, scores_updated_at DESC NULLS LAST) d
     ORDER BY live DESC, event_start, league_name`);
  const side = (name, art, score) => ({ name, short: art?.abbr || null, logo: art?.logo || null, score });
  return rows.map((g) => ({
    id: g.event_id, name: g.event_name, sport: g.sport_type, league: g.league_name, at: +new Date(g.event_start), live: g.live, over: g.over, clock: g.game_clock || g.game_status || null,
    on: g.broadcasts?.[0] || null, away: side(g.away_team, g.art?.away, g.away_score), home: side(g.home_team, g.art?.home, g.home_score)
  }));
}

async function guide(userId) {
  const [list, { rows: [{ n }] }, { runs }] = await Promise.all([guideSources.list(userId), pg.query('SELECT count(*)::int AS n FROM epg_guide_channels WHERE user_id = $1', [userId]), epgSyncService.getStatus()]);
  const used = list.filter((s) => s.enabled && !s.removed);
  const at = (t) => (t ? +new Date(t) : null);
  return {
    channels: n, programs: used.reduce((sum, s) => sum + (s.programs || 0), 0),
    guides: used.map((s) => ({ id: s.id, name: s.title || s.name, channels: s.inGuide, programs: s.programs || 0, loadedAt: at(s.loadedAt), until: at(s.until), failed: Boolean(s.error) }))
      .sort((a, b) => b.channels - a.channels),
    updates: runs.map((r) => ({ from: at(r.started_at), to: at(r.finished_at), ok: r.status === 'ok', partly: r.status === 'partial', summary: r.summary }))
  };
}

/** How busy the app was, by the hour, for a week. */
async function busy() {
  const { rows } = await pg.query(`
    SELECT (timestamp / 3600000) * 3600000::float8 AS at, round(avg(requests_per_minute))::int AS n
      FROM metrics_requests WHERE timestamp > $1 GROUP BY 1 ORDER BY 1`, [Date.now() - 7 * 864e5]);
  return rows;
}

async function space(userId) {
  const { computer, bytes, disk, clean } = await storage.view(userId);
  return { computer, bytes, disk, free: disk.free, leftovers: clean.bytes, auto: clean.auto };
}

const everyAccount = (userId) => keep(`accounts ${userId}`, KEEP_MS, () => accounts.read(userId));

const view = (userId) => keep(`view ${userId}`, KEEP_MS, async () => {
  const [mine, played, listings, used, disk] = await Promise.all([
    everyAccount(userId), part('games', games), part('guide', () => guide(userId)), part('activity', () => keep('busy', BUSY_KEEP_MS, busy)), part('storage', () => space(userId))
  ]);
  return { at: Date.now(), accounts: accounts.sumUp(mine), games: played, guide: listings, busy: used, storage: disk };
});

/** What plays and what works in the background right now. */
async function now(userId) {
  await metricsService.syncStreams();
  const { streams, bandwidth, requests, system } = metricsService.getSnapshot();
  const [sync, refresh, mine] = await Promise.all([part('sync', () => epgSyncService.getStatus()), part('refresh', () => sourceRefreshJobs.getStatus(userId)), everyAccount(userId)]);
  const names = new Map(mine.map((a) => [a.id, a.name || a.server]));
  const jobs = [];
  if (sync?.running) jobs.push({ id: 'guide', step: sync.running.step, done: Number(sync.running.progress) || 0 });
  if (refresh?.running) jobs.push({ id: 'accounts', step: refresh.running.step, done: refresh.running.total ? refresh.running.done / refresh.running.total : 0 });
  return {
    at: Date.now(),
    playing: streams.list.map((s, i) => ({ id: `${s.channelId}-${i}`, name: s.channel, from: names.get(Number(s.sourceId)) || null, kind: s.type, seconds: s.duration, bytes: s.bytesTransferred, mbps: s.mbps }))
      .sort((a, b) => b.seconds - a.seconds),
    mbps: Number(bandwidth.current.uploadMbps), jobs,
    server: {
      up: system.uptime.seconds, memory: system.memory.rss, perMinute: requests.perMinute, total: requests.total, errors: requests.errors,
      failing: requests.byEndpoint.filter((e) => e.errors).sort((a, b) => b.errors - a.errors).slice(0, 6).map(({ endpoint, total, errors }) => ({ endpoint, total, errors }))
    },
    people: metricsService.getActiveSessions().filter((s) => s.user_id === userId).map((s) => ({ id: s.session_id, page: s.current_page, seen: Number(s.last_seen), phone: /iPhone|Android|Mobile/.test(s.user_agent || '') }))
  };
}

module.exports = { view, now, accounts: everyAccount, forget: () => kept.clear() };
