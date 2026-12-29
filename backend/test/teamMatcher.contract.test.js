/**
 * teamMatcher's exports and its scores for one name per rule, taken from the
 * single-file version before it was split up. (eventChannelMismatch and the
 * dates have their own test, teamMatcher.eventChannel.test.js.)
 */
const { test } = require('node:test');
const assert = require('node:assert');
const m = require('../utils/teamMatcher');

test('exports the same names', () => {
  assert.deepStrictEqual(Object.keys(m), ['scrub', 'wordContains', 'scoreAliases', 'scoreLeagueContext', 'scoreText', 'matchChannel',
    'parseNameDates', 'eventChannelMismatch', 'normalizeLeague', 'LEAGUE_KEYWORDS', 'LEAGUE_SPORT']);
  assert.equal(Object.keys(m.LEAGUE_KEYWORDS).length, 17);
  assert.equal(m.LEAGUE_SPORT.qmjhl, 'hockey');
});

test('scrub, wordContains and normalizeLeague', () => {
  assert.equal(m.scrub('US: NHL | Boston Bruins [FHD] (Backup) 4K'), 'nhl boston bruins');
  assert.equal(m.scrub(null), '');
  assert.ok(m.wordContains('d.c. united vs x', 'D.C. United'));
  assert.ok(!m.wordContains('yorkshire', 'york'));
  assert.deepEqual(['Major League Soccer', 'NCAA Football', 'WNBA', 'College Basketball', 'NCAA Lacrosse', 'Curling', null].map(m.normalizeLeague),
    ['mls', 'cfb', 'wnba', 'cbb', 'ncaa', null, null]);
});

const team = (full, mascot, city) => ({ full: [full], mascot: [mascot], abbr: [], short: [], manual: [], city: [city] });
const HOME = team('Boston Bruins', 'Bruins', 'Boston');
const AWAY = team('Toronto Maple Leafs', 'Maple Leafs', 'Toronto');
const NHL = { sportType: 'hockey', leagueName: 'NHL' };
// [what it shows, channel, context, score, details that matter]
const CASES = [
  ['both teams and the league', { name: 'NHL: Boston Bruins vs Toronto Maple Leafs' }, NHL, 550, { homeTier: 'full', awayTier: 'full', leagueBonus: 50 }],
  ['two cities are not a matchup', { name: 'Boston to Toronto' }, NHL, 100, { homeTier: 'city', awayTier: 'city' }],
  ['a typo still counts, a little', { name: 'Bruns TV' }, NHL, 58, { homeTier: 'fuzzy' }],
  ['another league', { name: 'NBA Boston' }, NHL, -70, { leagueBonus: -120 }],
  ['another sport with no league', { name: 'Volleyball Bruins' }, NHL, -20, { leagueBonus: -120 }],
  ['the network, typed search', { name: 'USA | TNT HD' }, { ...NHL, broadcasterTerms: ['TNT'] }, 120, { broadcasterMatched: 'TNT' }],
  ['the network, a known game', { name: 'USA | TNT HD' }, { ...NHL, broadcasterTerms: ['TNT'], eventConfirmed: true }, 250, { broadcasterBonus: 250 }],
  ['one team beside the network adds nothing', { name: 'TNT Boston Bruins' }, { ...NHL, broadcasterTerms: ['TNT'], eventConfirmed: true }, 250, { loneTeamSuppressed: true }],
  ['a league-wide feed ranks below it', { name: 'NHL.TV 04' }, { ...NHL, broadcasterTerms: ['NHL.TV'], eventConfirmed: true }, 200, { broadcasterBonus: 150 }],
  ['ESPN+ is not ESPN', { name: ':ESPN+ 107' }, { ...NHL, broadcasterTerms: ['ESPN'] }, 0, { broadcasterMatched: null }],
  ['nor is ESPN SUR', { name: 'S013 | ESPN SUR' }, { ...NHL, broadcasterTerms: ['ESPN'] }, 0, { broadcasterMatched: null }],
  ['unless asked for', { name: 'S013 | ESPN SUR' }, { ...NHL, broadcasterTerms: ['ESPN', 'ESPN SUR'] }, 120, { broadcasterMatched: 'ESPN' }],
  ['a team\'s own channel needs more than the word', { name: 'Three Bruins.TV' }, { ...NHL, broadcasterTerms: ['BRUINS.TV'] }, 100, { broadcasterMatched: null }],
  ['such as the league', { name: 'NHL Bruins.TV' }, { ...NHL, broadcasterTerms: ['BRUINS.TV'] }, 270, { broadcasterMatched: 'BRUINS.TV' }],
  ['a two-letter code is ignored', { name: 'SN 1' }, { ...NHL, broadcasterTerms: ['SN'] }, 0, { broadcasterMatched: null }],
  ['a call sign keeps its case', { name: 'King Kong' }, { ...NHL, broadcasterTerms: ['KONG'] }, 0, { broadcasterMatched: null }],
  ['the guide names both teams', { name: 'Channel 5', currentProgramTitle: 'Bruins at Maple Leafs' }, NHL, 300, { epgConfirmed: true }],
  ['the guide names one', { name: 'Channel 5', currentProgramTitle: 'Bruins Pregame' }, NHL, 100, { epgConfirmed: true, programBonus: 100 }],
  ['the guide says something else', { name: 'Bruins', currentProgramTitle: 'Cooking' }, NHL, 0, { epgMismatch: true }],
  ['offline', { name: '(OFFLINE) Bruins' }, NHL, -9900, { offlinePenalty: -10000 }],
  ['another day\'s slot', { name: 'Bruins vs Maple Leafs 10/19' }, { ...NHL, eventDates: ['10/21'] }, -9600, { eventMismatch: 'dated 10/19' }]
];
for (const [what, channel, context, score, details] of CASES) {
  test(`score: ${what}`, () => {
    const r = m.matchChannel(channel, HOME, AWAY, context);
    assert.equal(r.score, score);
    for (const [k, v] of Object.entries(details)) assert.equal(r.details[k], v, k);
  });
}

test('details keep their shape, and a flat alias list still works', () => {
  const r = m.matchChannel({ name: 'Bruins' }, ['Bruins'], ['Leafs']);
  assert.equal(r.score, 100);
  assert.equal(r.details.homeTier, 'manual');
  assert.deepStrictEqual(Object.keys(r.details), ['nameScore', 'offlinePenalty', 'eventMismatch', 'loneTeamSuppressed', 'programBonus',
    'broadcasterBonus', 'broadcasterMatched', 'epgConfirmed', 'epgMismatch', 'hasEpgProgram', 'homeStage', 'awayStage', 'homeTier', 'awayTier',
    'homeMatch', 'awayMatch', 'leagueBonus', 'programDetails']);
});
