/**
 * Stale / wrong-game event channels and the city-as-nickname alias tier.
 *
 * Every channel name below is real: they are the candidates search-channel
 * ranked first for today's games on 2026-10-20, from a provider that keeps
 * per-event channels after the event and reuses the slot without renaming
 * it. "NHL: Anaheim Ducks vs New York Rangers @ Oct 19 :ESPN+ 22" won a
 * Ducks @ Islanders click on Oct 20 and was airing college volleyball.
 */
const test = require('node:test');
const assert = require('node:assert');
const { parseNameDates, eventChannelMismatch, matchChannel } = require('../utils/teamMatcher');

// The bundles getAliasesForTeam now produces for these teams. ESPN gives
// nickname "New York" (the city) for the Islanders and Rangers.
const islanders = { full: ['new york islanders'], mascot: [], abbr: ['nyi'], short: ['islanders'], manual: ['ny islanders', 'isles'], city: ['new york'] };
const ducks = { full: ['anaheim ducks'], mascot: [], abbr: ['ana'], short: ['ducks'], manual: [], city: ['anaheim'] };
const tonight = {
  sportType: 'Hockey',
  leagueName: 'NHL',
  broadcasterTerms: ['ESPN+'],
  eventConfirmed: true,
  eventDates: ['10/20'],
  otherTeamNames: ['new york rangers', 'rangers', 'colorado avalanche', 'avalanche', 'philadelphia flyers', 'flyers']
};
const score = (name, ctx = tonight) => matchChannel({ name, currentProgramTitle: null }, islanders, ducks, ctx);

test('parseNameDates reads every date format seen in the catalog, in order', () => {
  assert.deepStrictEqual(parseNameDates('NHL: Anaheim Ducks vs New York Rangers (Ducks Broadcast) @ Oct 19 7:00 PM :ESPN+  22'), [['10/19']]);
  assert.deepStrictEqual(parseNameDates('US - ESPN PLUS 48 : ANAHEIM DUCKS @ NEW YORK RANGERS OCT 19 – 7:00 PM ET / OCT 20 – 12:00 AM UK'), [['10/19'], ['10/20']]);
  assert.deepStrictEqual(parseNameDates('SEC+ / ACC extra 01: Alcorn State vs. Alabama (SECPLUS) @ 16 Sep 07:00 PM ET'), [['9/16']]);
  assert.deepStrictEqual(parseNameDates('Champions League | Liverpool FC vs. Villarreal CF | Tuesday, 20 October 2026 20:00'), [['10/20']]);
  assert.deepStrictEqual(parseNameDates('US (ESPN+ 358) | NHL: Oilers Broadcast (2026-09-19 20:00:00)'), [['9/19']]);
  // Numeric dates can be US M/D or UK D/M.
  assert.deepStrictEqual(parseNameDates('EFL01 | Wolverhampton Wanderers 19:45 Portsmouth (CH) 05/10'), [['5/10', '10/5']]);
  assert.deepStrictEqual(parseNameDates('EFL01 | Wolverhampton Wanderers 19:45 Portsmouth (CH) 20/10'), [['10/20']]);
});

test('parseNameDates finds no date in linear channel names', () => {
  for (const name of ['ESPN 24/7', '24/7: Xavier Renegade Angel', '### 24/7 PRIME VIDEO ###', 'MSG Sportsnet HD', ':BTN+  02', 'Sportsnet 360', 'NHL Network', 'MayDay TV 4', 'NHL 02 (ESPN)']) {
    assert.deepStrictEqual(parseNameDates(name), [], name);
  }
});

test('yesterday\'s event channel is rejected, even with a trailing UK date that is today', () => {
  assert.strictEqual(eventChannelMismatch('NHL: Anaheim Ducks vs New York Rangers (Ducks Broadcast) @ Oct 19 7:00 PM :ESPN+  22', tonight), 'dated 10/19');
  assert.strictEqual(eventChannelMismatch('US - ESPN PLUS 55 : NHL – DUCKS @ RANGERS / AVALANCHE @ FLYERS OCT 19 – 7:00 PM ET / OCT 20 – 1:00 AM UK', tonight), 'dated 10/19');
  assert.strictEqual(eventChannelMismatch('US (ESPN+ 456) | NHL: Islanders vs. Rangers (2026-10-06 20:00:00)', tonight), 'dated 10/6');
});

test('tonight\'s listings and undated linear channels are kept', () => {
  assert.strictEqual(eventChannelMismatch('NHL: Anaheim Ducks at New York Islanders @ Oct 20 7:00 PM :ESPN+  30', tonight), null);
  assert.strictEqual(eventChannelMismatch('US - ESPN PLUS 60 : NHL – DUCKS @ ISLANDERS OCT 20 – 7:00 PM ET / OCT 21 – 12:00 AM UK', tonight), null);
  assert.strictEqual(eventChannelMismatch('MSG Sportsnet HD', tonight), null);
  assert.strictEqual(eventChannelMismatch(':ESPN+  100', tonight), null);
  // UK D/M order for the right day.
  assert.strictEqual(eventChannelMismatch('EFL01 | Wolves 19:45 Portsmouth 05/10', { eventDates: ['10/5'] }), null);
});

test('a channel naming a different opponent is rejected unless it also names both of ours', () => {
  assert.strictEqual(eventChannelMismatch('NHL: Ducks vs Rangers :ESPN+ 22', tonight, false), 'names rangers');
  // Doubleheader slot carrying our game alongside another.
  assert.strictEqual(eventChannelMismatch('NHL – DUCKS @ ISLANDERS / AVALANCHE @ FLYERS', tonight, true), null);
});

test('the rules need the event: free-form searches are unaffected', () => {
  assert.strictEqual(eventChannelMismatch('NHL: Anaheim Ducks vs New York Rangers @ Oct 19 7:00 PM', {}), null);
});

test('matchChannel floors the stale Ducks–Rangers channel below any live candidate', () => {
  const stale = score('NHL: Anaheim Ducks vs New York Rangers (Ducks Broadcast) @ Oct 19 7:00 PM :ESPN+  22');
  const slot = score(':ESPN+  100');
  assert.ok(stale.score < 0, `stale scored ${stale.score}`);
  assert.strictEqual(stale.details.eventMismatch, 'dated 10/19');
  assert.ok(slot.score > stale.score);
  // "New York" is a city alias now, so it cannot earn the both-teams bonus.
  assert.strictEqual(stale.details.homeTier, 'city');
});

test('EPG confirmation overrides a stale name', () => {
  const r = matchChannel(
    { name: 'NHL: Anaheim Ducks vs New York Rangers @ Oct 19 7:00 PM :ESPN+  22', currentProgramTitle: 'NHL Hockey: Anaheim Ducks at New York Islanders' },
    islanders, ducks, tonight
  );
  assert.strictEqual(r.details.epgConfirmed, true);
  assert.strictEqual(r.details.eventMismatch, null);
  assert.ok(r.score > 0);
});

// Red Wings @ Kraken, 2026-10-20: ESPN listed KONG (Seattle) and KHN; the
// search picked "24-7 Godzilla vs King Kong". Real catalog names.
const krakenCtx = {
  sportType: 'Hockey',
  leagueName: 'NHL',
  broadcasterTerms: ['KONG', 'KHN', 'KCOP'],
  eventConfirmed: true,
  eventDates: ['10/20'],
  otherTeamNames: []
};
const kraken = { full: ['seattle kraken'], mascot: [], abbr: ['sea'], short: ['kraken'], manual: [], city: ['seattle'] };
const redWings = { full: ['detroit red wings'], mascot: [], abbr: ['det'], short: ['red wings'], manual: [], city: ['detroit'] };
const bcast = (name) => matchChannel({ name, currentProgramTitle: null }, kraken, redWings, krakenCtx).details.broadcasterMatched;

test('call signs match only as capitalised whole tokens', () => {
  assert.strictEqual(bcast('CITY| IND KONG SEATTLE ᴿᴬᵂ'), 'KONG');
  assert.strictEqual(bcast('US MY 13 (KCOP) Los Angeles'), 'KCOP');
  assert.strictEqual(bcast('My TV (KCOP) Los Angeles CA'), 'KCOP');
  for (const name of ['24-7 Godzilla vs King Kong', 'Blackbox King Kong', 'Hong Kong Fantastic TV', 'DE| SECHZEHNTELFINALE - ENGLAND Vs DR KONGO', 'NBC (KHNL) Honolulu HI']) {
    assert.strictEqual(bcast(name), null, name);
  }
});

test('24/7 loop channels are rejected for a game, dates like 24-07-2026 are not loops', () => {
  assert.strictEqual(eventChannelMismatch('24-7 Godzilla vs King Kong', krakenCtx), '24/7 loop channel');
  assert.strictEqual(eventChannelMismatch('24/7: Hong Kong Phooey', krakenCtx), '24/7 loop channel');
  assert.strictEqual(eventChannelMismatch('### 24/7 PRIME VIDEO ###', krakenCtx), '24/7 loop channel');
  assert.notStrictEqual(eventChannelMismatch('Hong Kong v Korea | 24-07-2026 | 18:00 (GMT)', { eventDates: ['7/24'] }), '24/7 loop channel');
  assert.strictEqual(eventChannelMismatch('CITY| IND KONG SEATTLE ᴿᴬᵂ', krakenCtx), null);
  // Free-form searches (no event context) are unaffected.
  assert.strictEqual(eventChannelMismatch('24-7 Godzilla vs King Kong', {}), null);
});

// Lightning @ Golden Knights, 2026-10-20: ESPN carrier listings of other
// games scored 250 and were tested ahead of the US ESPN feed.
const lightning = { full: ['tampa bay lightning'], mascot: [], abbr: ['tb', 'tbl'], short: ['lightning'], manual: [], city: ['tampa bay'] };
const knights = { full: ['vegas golden knights'], mascot: [], abbr: ['vgk'], short: ['golden knights'], manual: [], city: ['vegas'] };
const lightningCtx = { sportType: 'Hockey', leagueName: 'NHL', broadcasterTerms: ['ESPN'], eventConfirmed: true, eventDates: ['10/20', '10/21'], otherTeamNames: [] };
const scoreLightning = (name) => matchChannel({ name, currentProgramTitle: null }, knights, lightning, lightningCtx);

test('a channel naming a different matchup is rejected; our matchup and linear feeds are kept', () => {
  for (const name of ['(13:30) - Torino vs Roma - ESPN 2', '(16:00) - Villarreal vs Real Betis - ESPN 3', 'USA Real NHL 02: MTL VS CAR (TVAS Feed ) @ 7:00 pm', 'Tampa Bay Rays vs New York Yankees ESPN']) {
    const r = scoreLightning(name);
    assert.strictEqual(r.details.eventMismatch, 'different matchup', name);
    assert.ok(r.score < 0, name);
  }
  assert.strictEqual(scoreLightning('NHL: Lightning vs Golden Knights @ Oct 20 10:00 PM :ESPN 05').details.eventMismatch, null);
  assert.strictEqual(scoreLightning('USA: NHL 02 - ESPN').details.eventMismatch, null);
  assert.ok(scoreLightning('USA: NHL 02 - ESPN').score >= 250);
  // Free-form searches are unaffected.
  assert.strictEqual(eventChannelMismatch('(13:30) - Torino vs Roma - ESPN 2', {}), null);
});

// 2026-10-21: a Georgia State at Old Dominion college SOCCER click tested
// "NCAAF45: Georgia State at Kennesaw State 7pm | ESPN+" (college football):
// one of our teams plus the ESPN+ carrier scored 250, and NCAA men's soccer
// has no league team list, so the other-team rule had nothing to go on. A
// channel that says it is another sport is another game.
const georgiaState = { full: ['georgia state'], mascot: [], abbr: [], short: [], manual: [], city: [] };
const oldDominion = { full: ['old dominion'], mascot: [], abbr: [], short: [], manual: [], city: [] };
const collegeSoccer = {
  sportType: 'Soccer',
  leagueName: "NCAA Men's Soccer",
  broadcasterTerms: ['ESPN+'],
  eventConfirmed: true,
  eventDates: ['10/21'],
  otherTeamNames: []
};

test('a channel marked as another sport is a different game, digits after the marker included', () => {
  assert.match(eventChannelMismatch('NCAAF45: Georgia State at Kennesaw State 7pm | ESPN+', collegeSoccer, false, true) || '', /football/);
  assert.match(eventChannelMismatch('NCAAF 45: Georgia State at Kennesaw State', collegeSoccer, false, true) || '', /football/);
  const r = matchChannel({ name: 'NCAAF45: Georgia State at Kennesaw State 7pm | ESPN+', currentProgramTitle: null }, oldDominion, georgiaState, collegeSoccer);
  assert.ok(r.score < 0, `scored ${r.score}`);
});

test('the same sport, or no sport marker, is not rejected for it', () => {
  assert.strictEqual(eventChannelMismatch('NCAA Soccer: Georgia State at Old Dominion | ESPN+ 12', collegeSoccer, true, true), null);
  assert.strictEqual(eventChannelMismatch('ESPN+ 12: Georgia State at Old Dominion', collegeSoccer, true, true), null);
  // "NCAAM" is men's college anything, not basketball (2026-10-21: this
  // rejected the right channel for the same game).
  assert.strictEqual(eventChannelMismatch('NCAAM Soccer: Georgia State vs Old Dominion @ Oct 21 6:00 PM :ESPN+  22', collegeSoccer, true, true), null);
  const right = matchChannel({ name: 'NCAAM Soccer: Georgia State vs Old Dominion @ Oct 21 6:00 PM :ESPN+  22', currentProgramTitle: null }, oldDominion, georgiaState, collegeSoccer);
  assert.ok(right.score >= 100, `scored ${right.score}`);
  // "Field Hockey" names its own sport with the hockey word.
  assert.strictEqual(eventChannelMismatch('Big Ten Field Hockey: Iowa vs Maryland', { ...collegeSoccer, sportType: 'Field Hockey' }, true, true), null);
  assert.strictEqual(eventChannelMismatch('NFL 07: Bears vs Packers', { ...collegeSoccer, sportType: 'Football' }, true, true), null);
  // A free-form search (no event context) is never sport-filtered.
  assert.strictEqual(eventChannelMismatch('NCAAF45: Georgia State at Kennesaw State', {}, false, true), null);
});

// 2026-10-21: Cal Poly at UC Irvine. The two real channels ranked first (750)
// but their streams were dead, and the search went on to play
// "ESPN+ 002: 10/21 08:00 GOOD MORNING", which scored 300 on the ESPN+
// carrier alone and was airing an NFL replay. A dated per-game slot that names
// neither of our teams is another event's slot.
const ucIrvine = { full: ['uc irvine'], mascot: [], abbr: [], short: [], manual: [], city: [] };
const calPoly = { full: ['cal poly'], mascot: [], abbr: [], short: [], manual: [], city: [] };
test('a dated per-game slot that names neither team is another event', () => {
  for (const name of ['ESPN+ 002: 10/21 08:00 GOOD MORNING (GOOD MORNING )', 'ESPN+ 026: 10/21 17:00 NCAA : ACC NETWORK PODCAST (ACC NETWORK PODCAST)', 'ESPN+ 018: 10/21 14:00 COLLEGE LIVE (COLLEGE LIVE)']) {
    const r = matchChannel({ name, currentProgramTitle: null }, ucIrvine, calPoly, collegeSoccer);
    assert.ok(r.score < 0, `${name} scored ${r.score}`);
  }
  for (const name of ['ESPN+ 085: 10/21 21:00 CAL POLY VS UC IRVINE', 'NCAAM Soccer: Cal Poly vs UC Irvine @ Oct 21 9:00 PM :ESPN+  52']) {
    const r = matchChannel({ name, currentProgramTitle: null }, ucIrvine, calPoly, collegeSoccer);
    assert.ok(r.score >= 100, `${name} scored ${r.score}`);
  }
  // An undated network channel still stands on the carrier: "ESPN2 HD".
  assert.strictEqual(eventChannelMismatch('US : ESPN 2 FHD', collegeSoccer, false, false), null);
});
