/**
 * Runs POST /search-channel over real HTTP with a made-up catalog: the database,
 * the guide, the AI picker and ffprobe are stand-ins that record what they are asked.
 * Require this before the router (the stand-ins must be in place first).
 */
const express = require('express');
const { stub } = require('./streamHarness');
const http = require('http');

const bench = { user: { id: 7 } };
/** Fresh world. names: channel names in database order; every name exists on `sources`. */
bench.reset = (world = {}) => {
  bench.log = [];
  bench.w = {
    names: [], sources: [{ id: 1, host: 'a.test' }], blacklist: [], event: null, epgHits: [], airing: {}, probe: () => 720, slots: {},
    aliases: {}, leagueTeams: [], ai: null, soccer: [], copies: {}, ...world
  };
};
bench.reset();
const note = (kind, data) => bench.log.push([kind, data]);

const rowsFor = (name) => bench.w.sources.flatMap((s) => (bench.w.copies[name] || [name]).map((n, i) => ({
  id: `xtream_${bench.w.names.indexOf(name)}${i || ''}_${s.id}`, name: n, logo: null, url: `http://${s.host}/live/u/p/${bench.w.names.indexOf(name)}.ts`,
  epg_channel_id: bench.w.airing[name] ? `epg-${name}` : null, category: 'C', source_id: s.id, source_name: `S${s.id}`, source_type: 'xtream',
  source_url: `http://${s.host}`, source_username: `u${s.id}`, source_password: 'p', source_mac: null, event_refresh_at: s.refreshed || null, ...(s.row || {})
})));
stub('services/postgresService', {
  CHANNEL_NAME_MAX_BYTES: 500,
  query: async (sql, params) => {
    const s = sql.replace(/\s+/g, ' ').trim();
    note('sql', [s, params]);
    if (bench.w.dbError && bench.w.dbError.test(s)) throw new Error('db down');
    if (/FROM blacklisted_channels/.test(s)) return { rows: bench.w.blacklist.map((n) => ({ channel_name: n })) };
    if (/FROM live_events/.test(s)) return { rows: bench.w.event ? [bench.w.event] : [] };
    if (/FROM iptv_channel_names/.test(s)) {
      const [, limit, offset] = s.match(/LIMIT (\d+) OFFSET (\d+)$/);
      return { rows: bench.w.names.slice(+offset, +offset + +limit).map((name) => ({ name })) };
    }
    return { rows: params[1].flatMap(rowsFor) };
  }
});
stub('services/vodSlots', { slotsFor: async (_u, [id]) => ({ [id]: { state: bench.w.slots[id] || 'free' } }) });
stub('services/teamAliasesService', {
  getAliasesForTeam: async (league, team) => { if (bench.w.aliasError) throw new Error('aliases down'); return bench.w.aliases[team] || null; },
  getLeagueTeamNames: async () => bench.w.leagueTeams
});
stub('services/broadcasterMatchStats', { recordSearch: (r) => note('stats', r) });
stub('utils/epgSearch', { findChannelsByEpg: async (q) => { note('epg', q); return bench.w.epgHits; } });
stub('services/epgAiringNowService', { getAiringTitles: async (ids) => new Map(ids.map((id) => [id, bench.w.airing[id.slice(4)]])) });
stub('utils/liveSoccerTvEnricher', { lookupSoccerBroadcasters: async () => bench.w.soccer });
stub('services/ai/aiChannelMatcher', {
  isEnabled: () => Boolean(bench.w.ai),
  resolveBroadcasters: async (q) => { note('ai-networks', q); return bench.w.ai.networks || []; },
  rerankCandidates: async ({ channels, event }) => {
    note('ai-rank', { names: channels.map((c) => c.name), event });
    if (bench.w.ai.fail) throw new Error('ai down');
    return bench.w.ai.reverse ? [...channels].reverse() : channels;
  }
});
stub('utils/streamAgents', {
  httpAgent: undefined, httpsAgent: undefined,
  // probe(url) -> height, 0 for no video, 'stall' for a trickle, 'hang' until cancelled, or a message to fail with.
  execFileAsync: async (bin, args, opts) => {
    const url = args.at(-1);
    note('probe', { bin, args, timeout: opts.timeout });
    const height = bench.w.probe(url);
    if (height === 'hang') {
      return new Promise((_, reject) => { opts.signal.addEventListener('abort', () => { note('probe-cancelled', url); reject(new Error('aborted')); }); });
    }
    if (typeof height === 'string' && height !== 'stall') throw new Error(height);
    const packets = Array.from({ length: height === 'stall' ? 3 : 90 }, () => ({ codec_type: 'video' }));
    return { stdout: JSON.stringify({ streams: height === 0 ? [{ codec_type: 'audio' }] : [{ codec_type: 'video', height: height === 'stall' ? 720 : height }], packets }) };
  }
});

/** Serves a router; returns { search(body), open(body), close }. */
bench.serve = async (router) => {
  const app = express();
  // The pause stands for the real sign-in step's database lookups. The handler counts on it: the request's
  // own 'close' (body fully read) must have fired before it starts listening, or it takes it for a hang-up.
  app.use(express.json(), (req, _res, next) => { req.user = bench.user; setTimeout(next, 5); }, router);
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const url = `http://127.0.0.1:${server.address().port}/search-channel`;
  return {
    search: async (body) => {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const text = await res.text();
      const ndjson = /x-ndjson/.test(res.headers.get('content-type'));
      return { status: res.status, headers: res.headers, lines: ndjson ? text.split('\n').filter(Boolean).map((l) => JSON.parse(l)) : null, json: ndjson ? null : JSON.parse(text) };
    },
    /** A search left running; hangUp() drops it like the Cancel button. */
    open: (body) => {
      const req = http.request(url, { method: 'POST', agent: false, headers: { 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('error', () => {}); });
      req.on('error', () => {});
      req.end(JSON.stringify(body));
      return { hangUp: () => req.destroy() };
    },
    close: () => { server.closeAllConnections(); server.close(); }
  };
};
bench.of = (kind) => bench.log.filter(([k]) => k === kind).map(([, d]) => d);
module.exports = bench;
