/**
 * POST /api/live-events/search-channel ("Find alternative", ticker plays, the
 * other-feeds drawer): the lines it streams, what it asks the database, and the
 * order it tests channels in. Written against the single-file version before it
 * was split up.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const bench = require('./helpers/searchBench');
const H = require('./helpers/streamHarness');
const router = require('../routes/liveEvents/searchChannel');

let api;
before(async () => { api = await bench.serve(router); });
beforeEach(() => { bench.user = { id: 7 }; bench.reset(); });
after(() => { api.close(); setTimeout(() => process.exit(process.exitCode || 0), 100).unref(); });

const done = (r) => r.lines.at(-1);
const probed = () => bench.of('probe').map((p) => p.args.at(-1));
const nameQueries = () => bench.of('sql').filter(([s]) => /FROM iptv_channel_names/.test(s));
const expansions = () => bench.of('sql').filter(([s]) => /FROM iptv_channels_search/.test(s));
const team = (full, mascot, city) => { const tiered = { full: [full], mascot: [mascot], abbr: [], short: [], manual: [], city: [city] }; return { tiered, aliases: [full, mascot, city] }; };
const GAME = {
  aliases: { 'Edmonton Oilers': team('Edmonton Oilers', 'Oilers', 'Edmonton'), 'Minnesota Wild': team('Minnesota Wild', 'Wild', 'Minnesota') },
  leagueTeams: ['ducks', 'oilers', 'wild'],
  event: { sport_type: 'Hockey', league_name: 'NHL', broadcasts: ['TNT'], event_start: '2026-10-22T01:00:00Z' }
};
const ASK = { query: 'Minnesota Wild at Edmonton Oilers', espnEventId: 'e1' };

test('one route; signed out and short queries are refused before any work', async () => {
  assert.deepStrictEqual(H.routesOf(router), ['POST /search-channel']);
  const short = await api.search({ query: ' a ' });
  assert.deepEqual([short.status, short.json], [400, { success: false, error: 'Search query must be at least 2 characters' }]);
  bench.user = null;
  const out = await api.search({ query: 'ESPN' });
  assert.deepEqual([out.status, out.json], [401, { error: 'Authentication required' }]);
  assert.equal(bench.log.length, 0);
});

test('a plain search: the lines as they stream, and the winner', async () => {
  bench.reset({ names: ['ESPN HD', 'ESPN 2'], probe: (u) => (u.endsWith('/1.ts') ? 1080 : 'Connection refused\nmore') });
  const r = await api.search({ query: ' ESPN ' });
  assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control'), r.headers.get('x-accel-buffering')],
    [200, 'application/x-ndjson', 'no-cache, no-transform', 'no']);
  assert.deepEqual(r.lines, [
    { type: 'progress', phase: 'start', query: 'ESPN', maxBatches: 5, batchSize: 40, epgFirst: false },
    { type: 'progress', phase: 'querying', query: 'ESPN', batch: 1, tested: 0, matched: 0 },
    { type: 'progress', phase: 'fetched', query: 'ESPN', matched: 2, tested: 0, batch: 1 },
    { type: 'progress', phase: 'probing', batch: 1, names: ['ESPN HD', 'ESPN 2'], position: 0, total: 2, tested: 0 },
    { type: 'progress', phase: 'tested', query: 'ESPN', tested: 2, matched: 2, lastCandidate: 'ESPN 2' },
    { type: 'done', success: true, tested: 2, matched: 2, channel: {
      id: 'xtream_1_1', name: 'ESPN 2', logo: null, url: 'http://a.test/live/u/p/1.ts', sourceId: 1, sourceName: 'S1', sourceType: 'xtream',
      sourceUrl: 'http://a.test', sourceUsername: 'u1', sourcePassword: 'p', sourceMac: null, category: 'C', quality: 1080, searchQuery: 'ESPN', searchOffset: 2
    } }
  ]);
  assert.deepEqual(bench.of('probe')[0], { bin: 'ffprobe', timeout: 12000, args: ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_packets',
    '-read_intervals', '%+4', '-rw_timeout', '5000000', 'http://a.test/live/u1/p/0.ts'] });
  assert.deepEqual(bench.of('stats'), [{ rawCodes: [], sportType: null, leagueName: null, aliasCountByCode: {}, matchedTerm: null, termsForCode: {}, searchFailed: false }]);
});

test('exclusions reach the right query', async () => {
  bench.reset({ names: ['ESPN'], blacklist: ['ESPN bad'] });
  await api.search({ query: 'ESPN', excludeSourceIds: [4, 5], excludeChannelIds: ['x1'], excludeChannelNames: ['ESPN now'] });
  const [sql, params] = nameQueries()[0];
  assert.match(sql, /WHERE c\.user_id = \$1 AND \(c\.name ILIKE \$2\) AND \(LOWER\(c\.name\) != LOWER\(\$3\)\) AND c\.name != \$4 \) n/);
  assert.match(sql, /ORDER BY off ASC, td DESC, sc DESC, ROW_NUMBER\(\) OVER \(PARTITION BY off, td, sc, carrier ORDER BY name\), name LIMIT 500 OFFSET 0$/);
  assert.deepEqual(params, [7, '%ESPN%', 'ESPN now', 'ESPN bad', '%OFFLINE%']);
  const [expand, expandParams] = expansions()[0];
  assert.match(expand, /octet_length\(c\.name\) <= 500 AND s\.id NOT IN \(\$3, \$4\) AND c\.channel_id NOT IN \(\$5\)$/);
  assert.deepEqual(expandParams, [7, ['ESPN'], 4, 5, 'x1']);
});

test('nothing found, nothing working, too low a quality', async () => {
  const none = done(await api.search({ query: 'ESPN' }));
  assert.deepEqual(none, { type: 'done', success: false, error: 'No channels found', message: 'No channels found matching "ESPN"', tested: 0, matched: 0, broadcastersAttempted: [] });
  assert.equal(bench.of('stats')[0].searchFailed, true);

  bench.reset({ names: ['ESPN A', 'ESPN B', 'ESPN C'], probe: (u) => ({ 0: 'stall', 1: 0, 2: 'x' })[u.match(/(\d)\.ts/)[1]] });
  const dead = done(await api.search({ query: 'ESPN' }));
  assert.deepEqual([dead.error, dead.message, dead.tested], ['No working streams found', 'Tested 3 of 3 channels matching "ESPN" but none were working', 3]);

  bench.reset({ names: ['ESPN A'], probe: () => 480 });
  const low = done(await api.search({ query: 'ESPN', minQuality: '720' }));
  assert.equal(low.message, 'Tested 1 channels matching "ESPN" - 1 were working but below 720p quality');

  bench.reset({ dbError: /iptv_channel_names/ });
  assert.deepEqual(done(await api.search({ query: 'ESPN' })), { type: 'error', error: 'db down' });
});

test('batches: 5 of 40 streams, tested 5 at a time; copies on one server are one stream; the offset skips ahead', async () => {
  bench.reset({ names: Array.from({ length: 300 }, (_, i) => `ESPN ${i}`), sources: [{ id: 1, host: 'a.test' }, { id: 2, host: 'a.test', refreshed: '2026-01-01' }, { id: 3, host: 'b.test' }], probe: () => 'dead' });
  const r = await api.search({ query: 'ESPN' });
  assert.equal(done(r).tested, 200);
  assert.deepEqual(r.lines.filter((l) => l.phase === 'querying').map((l) => l.batch), [1, 2, 3, 4, 5]);
  assert.ok(r.lines.filter((l) => l.phase === 'probing').every((l) => l.names.length === 5));
  assert.deepEqual(probed().slice(0, 3), ['http://a.test/live/u2/p/0.ts', 'http://b.test/live/u3/p/0.ts', 'http://a.test/live/u2/p/1.ts'], 'the account refreshed last stands for its server');
  assert.deepEqual([nameQueries().length, expansions()[0][1][1].length], [1, 100]);

  bench.log = [];
  bench.w.probe = () => 720;
  const next = done(await api.search({ query: 'ESPN', searchOffset: 41 }));
  assert.deepEqual([next.channel.name, next.channel.sourceId, next.channel.searchOffset], ['ESPN 20', 3, 42]);
});

test('a working copy on an account with room beats one on a full account', async () => {
  bench.reset({ names: ['ESPN A', 'ESPN B'], sources: [{ id: 1, host: 'a.test' }, { id: 2, host: 'b.test' }], slots: { 1: 'full' } });
  assert.equal(done(await api.search({ query: 'ESPN' })).channel.sourceId, 2);
});

test('a game: guide first, with the whole question asked of it', async () => {
  bench.reset({ ...GAME, epgHits: ['One', 'One', 'Two'].map((name, i) => ({ epgTitle: 'Wild at Oilers', channel: { id: `c${i}`, name, url: `http://g.test/${i}`, source_url: 'http://g.test', source_id: 1 } })) });
  const r = await api.search({ ...ASK, excludeSourceIds: [9], excludeChannelIds: ['q'] });
  assert.deepEqual(bench.of('epg'), [{ homeAliases: GAME.aliases['Edmonton Oilers'].tiered, awayAliases: GAME.aliases['Minnesota Wild'].tiered, userId: 7,
    sessionId: undefined, excludeSourceIds: [9], excludeChannelIds: ['q'], limit: 30 }]);
  assert.equal(r.lines[0].epgFirst, true);
  assert.ok(r.lines.slice(1, -1).every((l) => l.note === 'epg-first'));
  assert.deepEqual(probed(), ['http://g.test/0', 'http://g.test/2']);
  const d = done(r);
  assert.deepEqual([d.channel.name, d.channel.epgConfirmed, d.channel.epgProgram, d.channel.searchOffset], ['One', true, 'Wild at Oilers', 0]);
  assert.equal(nameQueries().length, 0);
});

test('a game: the ranking query, the scores that decide the test order, and who gets the credit', async () => {
  bench.reset({ ...GAME, probe: (u) => (u.endsWith('/4.ts') ? 720 : 'dead'),
    names: ['Cooking Edmonton', 'NHL: Ducks vs Oilers', 'Oilers TV', 'Minnesota Wild vs Edmonton Oilers 10/19', 'USA | TNT HD', 'NHL Minnesota Wild @ Edmonton Oilers', '(OFFLINE) TNT'] });
  const r = await api.search(ASK);
  const [sql, params] = nameQueries()[0];
  assert.deepEqual(params.slice(0, 7), [7, '%Edmonton Oilers%', '%Edmonton%', '%Oilers%', '%Minnesota Wild%', '%Minnesota%', '%Wild%']);
  assert.ok(sql.includes('THEN 30 ELSE 0 END)') && sql.includes('THEN 40 ELSE 0 END)') && sql.includes('THEN -30 ELSE 0 END)') && sql.includes('THEN 25 ELSE 0 END)'));
  assert.ok(['%Oct 21%', '%21 Oct%', '%10/21%', '%2026-10-21%', '\\mNHL\\M'].every((p) => params.includes(p)), 'the game\'s day in US Eastern goes first');
  assert.deepEqual(r.lines.find((l) => l.phase === 'probing').names, ['NHL Minnesota Wild @ Edmonton Oilers', 'USA | TNT HD', 'Oilers TV']);
  assert.equal(done(r).channel.name, 'USA | TNT HD');
  assert.deepEqual([bench.of('stats')[0].rawCodes, bench.of('stats')[0].matchedTerm, bench.of('stats')[0].sportType], [['TNT'], 'TNT', 'Hockey']);
});

test('a game: the reasons a search comes up empty', async () => {
  bench.reset({ ...GAME, names: ['Cooking Edmonton'] });
  const poor = done(await api.search(ASK));
  assert.match(poor.message, /^1 channels had ".*" in their name, but none looked like a real match for this event$/);
  assert.deepEqual(poor.broadcastersAttempted, ['TNT']);

  const names = ['TNT 1', 'TNT 2', 'TNT 3'];
  bench.reset({ ...GAME, names, airing: Object.fromEntries(names.map((n) => [n, 'Cooking'])), probe: () => 'dead' });
  assert.match(done(await api.search(ASK)).message, /^This game doesn't appear to be airing right now — checked 3 channels/);
  bench.w.airing['TNT 1'] = 'Oilers at Wild';
  assert.match(done(await api.search(ASK)).message, /none were working \(1\/3 channels had program data confirming the match\)$/);
});

test('a game with failing look-ups still searches by team name', async () => {
  bench.reset({ ...GAME, aliasError: true, names: ['Edmonton Oilers TV'] });
  assert.equal(done(await api.search(ASK)).channel.name, 'Edmonton Oilers TV');
  bench.reset({ names: ['Edmonton Oilers TV'], dbError: /live_events/ });
  assert.equal(done(await api.search(ASK)).success, true);
});

test('brand mode: the linear channel, not the slots that share its letters', async () => {
  bench.reset({ names: ['ESPN+ 285', 'ESPN3', 'USA: ESPN HD', 'ESPN', 'ESPN (East)'] });
  const r = await api.search({ query: 'ESPN', mode: 'brand' });
  assert.deepEqual(r.lines.find((l) => l.phase === 'probing').names, ['ESPN', 'ESPN (East)', 'USA: ESPN HD']);
  assert.ok(nameQueries()[0][0].includes("AND c.name !~* '^[[:space:]]*[Ss][0-9]+[[:space:]]*\\||[0-9]{1,2}/[0-9]{1,2}|\\yvs\\y'"));

  bench.reset({ names: ['SEC NETWORK+ 1'] });
  assert.equal(done(await api.search({ query: 'SECN+', mode: 'brand' })).success, true, 'a code finds its spelled-out name');
  bench.reset({ names: ['MLB NETWORK'] });
  await api.search({ query: 'MLB.TV', mode: 'brand', aliases: ['MLB NETWORK', 'x', 5] });
  assert.deepEqual(nameQueries()[0][1].slice(0, 2), [7, '%MLB.TV%']);
  assert.match(nameQueries()[0][1][2], /MLB NETWORK/);
  assert.match(nameQueries()[0][0], /c\.name ILIKE \$2 OR c\.name ~\* \$3\)/);
});

test('list only: the ranking without a single test or a statistic', async () => {
  bench.reset({ ...GAME, names: ['Oilers TV', 'USA | TNT HD', 'TNT 2'], airing: { 'Oilers TV': 'Wild at Oilers' },
    epgHits: [{ epgTitle: 'Wild at Oilers', channel: { id: 'g', name: 'Guide', url: 'http://g/1', source_id: 1 } }] });
  const r = await api.search({ ...ASK, listOnly: true, listLimit: 3 });
  const d = done(r);
  assert.deepEqual([d.type, d.success, d.listOnly, d.matched], ['done', true, true, 3]);
  assert.deepEqual(d.candidates.map((c) => [c.name, c.epgConfirmed, c.broadcaster, c.relevanceScore]), [['Guide', true, null, null], ['Oilers TV', true, null, 400], ['USA | TNT HD', false, 'TNT', 250]]);
  assert.deepEqual(Object.keys(d.candidates[1]), ['id', 'name', 'logo', 'url', 'sourceId', 'sourceName', 'sourceType', 'sourceUrl', 'sourceUsername',
    'sourcePassword', 'sourceMac', 'category', 'epgChannelId', 'epgProgram', 'epgConfirmed', 'broadcaster', 'relevanceScore']);
  assert.deepEqual([bench.of('probe').length, bench.of('stats').length], [0, 0]);
});

test('the AI picker: names networks nobody listed, and ranks once per search', async () => {
  bench.reset({ names: Array.from({ length: 50 }, (_, i) => `TNT ${i}`), ai: { networks: ['TNT'], reverse: true }, probe: () => 'dead' });
  const r = await api.search({ query: 'Daytona 500', sportType: 'Racing', leagueName: 'NoSuchLeague' });
  assert.deepEqual(bench.of('ai-networks'), [{ sportType: 'Racing', leagueName: 'NoSuchLeague', eventName: 'Daytona 500' }]);
  assert.equal(bench.of('ai-rank').length, 1);
  assert.equal(r.lines.find((l) => l.phase === 'probing').names[0], 'TNT 39');
  bench.reset({ names: ['ESPN 1', 'ESPN 2'], ai: { fail: true } });
  assert.equal(done(await api.search({ query: 'ESPN' })).channel.name, 'ESPN 1');
});

test('Stalker: tested with a fresh link, the lost stream id put back', async () => {
  const provider = await H.startProvider();
  provider.portalCmd = 'ffmpeg http://box.test/play?stream=&token=1';
  bench.reset({ names: ['ESPN'], sources: [{ id: 1, host: 'a.test', row: { source_type: 'stalker', source_mac: '00:1A', url: `${provider.base}/portal.php?action=create_link&cmd=${encodeURIComponent('ffmpeg http://x/?stream=88&y')}` } }] });
  assert.equal(done(await api.search({ query: 'ESPN' })).success, true);
  assert.equal(provider.requests[0].headers.cookie, 'mac=00:1A; stb_lang=en; timezone=America/New_York');
  assert.deepEqual(bench.of('probe')[0].args.slice(-3), ['-headers', 'Cookie: mac=00:1A; stb_lang=en\r\nUser-Agent: Mozilla/5.0 (QtEmbedded; U; Linux; C)', 'http://box.test/play?stream=88&token=1']);
  provider.close();
});

test('Cancel stops the running tests and starts no more', async () => {
  bench.reset({ names: Array.from({ length: 20 }, (_, i) => `ESPN ${i}`), probe: () => 'hang' });
  const running = api.open({ query: 'ESPN' });
  assert.ok(await H.until(() => bench.of('probe').length === 5));
  running.hangUp();
  assert.ok(await H.until(() => bench.of('probe-cancelled').length === 5));
  await H.sleep(100);
  assert.equal(bench.of('probe').length, 5);
});

test('a soccer game with no listed network is looked up by its teams', async () => {
  bench.reset({ names: ['ESPN HD'], soccer: ['ESPN'] });
  const r = await api.search({ query: 'A FC vs B FC', sportType: 'Soccer', leagueName: 'NoSuchLeague' });
  assert.notEqual(done(r).type, 'error', JSON.stringify(done(r)));
});
