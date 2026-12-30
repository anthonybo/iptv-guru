/** Sports in the Guide beyond US cable: teams' own channels by league and team, other countries' sports by tvg-id. */
const { test } = require('node:test');
const assert = require('node:assert');
const { buildLinks, teamOf } = require('../workers/guideLinks');

const EPG = [
  ['NBA-PhoenixSuns.us', 'NBA - Phoenix Suns'], ['WNBA-PhoenixMercury.us', 'WNBA - Phoenix Mercury'], ['MLS-NashvilleSC.us', 'MLS - Nashville SC'],
  ['ESPN.HD.us2', 'ESPN HD'], ['ESPN.au', 'ESPN'], ['Sky.Sports.F1.HD.uk', 'Sky Sports F1 HD'], ['BBC.One.uk', 'BBC One'],
].map(([id, name]) => ({ id, name, source_id: 's' }));
const FEEDS = {
  1: ['USA: NBA PHOENIX SUNS'], 2: ['US - NBA TEAMS - PHOENIX SUNS FHD'], 3: ['NBA | Phoenix Suns'], 4: ['Phoenix Suns vs Utah Jazz @ Oct 16 10:00 PM :NBA  11'],
  5: ['US - NBA GAME 20 : PHOENIX SUNS @ PORTLAND TRAIL BLAZERS'], 6: ['WNBA: Phoenix Mercury'], 7: ['MLS TEAMS | Nashville'], 8: ['US| ESPN HD'],
  9: ['UK| SKY F1', 'Sky.Sports.F1.HD.uk'], 10: ['UK| BBC 1', 'BBC.One.uk'], 11: ['NHL | Phoenix Suns'], 12: ['AU| ESPN', 'ESPN.au'],
};

test('teams and foreign sports channels get their own feeds, and games or other leagues do not', async () => {
  const links = {}; let rows;
  await buildLinks({ query: async (sql, p) => {
    if (/FROM epg_channels WHERE id ~/.test(sql)) return { rows: EPG };
    if (/pg_relation_size/.test(sql)) return { rows: [{ n: 1 }] };
    if (/WHERE ctid >=/.test(sql)) return { rows: p[2] === '(0,0)' ? Object.entries(FEEDS).map(([id, [name, tvg]]) => ({ source_id: 1, channel_id: id, name, tvg_id: tvg || '' })) : [] };
    if (/SELECT id, url FROM iptv_sources/.test(sql)) return { rows: [{ id: 1, url: 'http://10.0.0.1:8080' }] };
    if (/INSERT INTO new_guide_links/.test(sql)) p[2].forEach((id, i) => { (links[id] ||= []).push(p[4][i]); });
    if (/INSERT INTO epg_guide_channels/.test(sql)) rows = p[3].map((name, i) => `${name}: ${p[4][i]}`);
    return { rows: [] };
  } }, 1, { sourceIds: ['s'] });
  assert.deepStrictEqual(links, {
    'NBA-PhoenixSuns.us': ['1', '2', '3'], 'WNBA-PhoenixMercury.us': ['6'], 'MLS-NashvilleSC.us': ['7'], 'ESPN.HD.us2': ['8'], 'Sky.Sports.F1.HD.uk': ['9'], 'ESPN.au': ['12'],
  });
  assert.deepStrictEqual(rows.sort(), ['ESPN (AU): Sports', 'ESPN: Sports', 'MLS - Nashville SC: Sports', 'NBA - Phoenix Suns: Sports', 'Sky Sports F1 (UK): Sports', 'WNBA - Phoenix Mercury: Sports']);
  assert.equal(teamOf('US| CNN HD'), null);
});
