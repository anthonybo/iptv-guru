const { scrub, wordContains } = require('./text');
const { otherSportMarked } = require('./leagues');

// A "24/7" loop channel ("24-7 Godzilla vs King Kong", "24/7: Hong Kong
// Phooey") replays one show or film forever; it is never a live game. 14,244
// of one catalog's names were 24/7 channels. "24-07-2026" is a date, not one.
const LOOP_CHANNEL_RE = /(^|[^0-9])24\s?[/-]\s?7(?![0-9])/;

// Calendar dates written into a channel name, in the order they appear,
// each as the list of 'M/D' readings it could be. Numeric dates are
// ambiguous: US listings write M/D and UK ones D/M ("EFL01 | Wolves 19:45
// Portsmouth 20/10"), so "05/10" is ['5/10', '10/5']. Providers
// keep per-event channels after the event and reuse the slot for whatever
// airs next without renaming it, so "NHL: Anaheim Ducks vs New York Rangers
// @ Oct 19 7:00 PM :ESPN+ 22" was airing college volleyball on Oct 20.
// Formats seen in real catalogs: "Oct 19", "OCT 19 – 7:00 PM", "16 Sep",
// "Sat 12 Sep", "05/05", "(2026-09-19 20:00:00)". A month name followed by a time ("Sep 07:00") is
// not a day, hence the (?![\d:]) guard.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
function parseNameDates(name) {
  if (!name) return [];
  const found = []; // [index, ['M/D', ...]]
  const valid = (month, day) => month >= 1 && month <= 12 && day >= 1 && day <= 31;
  const push = (month, day, index) => {
    if (valid(month, day)) found.push([index, [`${month}/${day}`]]);
  };
  const monthOf = (word) => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;
  let m;
  const monthDay = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?![\\d:])`, 'gi');
  while ((m = monthDay.exec(name))) push(monthOf(m[1]), +m[2], m.index);
  const dayMonth = new RegExp(`\\b(\\d{1,2})\\s+${MONTH_RE}(?![a-z])`, 'gi');
  while ((m = dayMonth.exec(name))) push(monthOf(m[2]), +m[1], m.index);
  const numeric = /\b(\d{1,2})\/(\d{1,2})\b/g;
  while ((m = numeric.exec(name))) {
    if (m[0] === '24/7') continue; // "ESPN 24/7" is not July 24
    const readings = [[+m[1], +m[2]], [+m[2], +m[1]]].filter(([mo, d]) => valid(mo, d)).map(([mo, d]) => `${mo}/${d}`);
    if (readings.length > 0) found.push([m.index, [...new Set(readings)]]);
  }
  const iso = /\b(?:19|20)\d{2}-(\d{1,2})-(\d{1,2})\b/g;
  while ((m = iso.exec(name))) push(+m[1], +m[2], m.index);
  found.sort((a, b) => a[0] - b[0]);
  return found.map(([, readings]) => readings);
}

// Why a channel is a past or different-game event channel rather than this
// game's feed, or null. Both checks need the caller to know the event
// (context.eventDates / context.otherTeamNames), so free-form searches are
// unaffected.
//   - The name's FIRST date is not the game's. Listings lead with the
//     primary (US Eastern) date; a trailing UK date is the next day for an
//     evening game, so "OCT 19 – 7:00 PM ET / OCT 20 – 12:00 AM UK" is
//     yesterday's game even though it also says Oct 20.
//   - The name names a different team in the same league ("DUCKS @ RANGERS"
//     for a Ducks @ Islanders game), unless it also names both of ours —
//     a doubleheader slot "DUCKS @ ISLANDERS / AVALANCHE @ FLYERS" is ours.
// A named matchup: "Villarreal vs Real Betis", "MTL VS CAR", "Ducks @ Rangers".
const MATCHUP_RE = /\s(vs\.?|v)\s|\s@\s/i;

// ourTeamNamed: whether either of our teams appears at a real tier. Only
// callers that scored the name know; when it is not passed, the matchup rule
// is skipped rather than assuming "no".
function eventChannelMismatch(name, context = {}, bothTeamsNamed = false, ourTeamNamed = undefined) {
  if (!name) return null;
  if ((context.eventDates || context.otherTeamNames) && LOOP_CHANNEL_RE.test(name)) {
    return '24/7 loop channel';
  }
  // A channel that says it is another sport ("NCAAF45: Georgia State at
  // Kennesaw State" for a Georgia State college soccer game) is another game.
  if (context.sportType && (context.eventDates || context.otherTeamNames)) {
    const other = otherSportMarked(name, context.sportType);
    if (other) return `${other} channel`;
  }
  const eventDates = context.eventDates || [];
  if (eventDates.length > 0) {
    const dates = parseNameDates(name);
    if (dates.length > 0 && !dates[0].some((d) => eventDates.includes(d))) {
      return `dated ${dates[0].join(' or ')}`;
    }
  }
  // A dated per-game slot that names neither of our teams is another
  // event's slot, even dated today: "ESPN+ 002: 10/21 08:00 GOOD MORNING"
  // scored 300 on the ESPN+ carrier alone and was played for Cal Poly at
  // UC Irvine after the two real slots' streams were dead. Undated network
  // channels ("ESPN 2 FHD") are unaffected.
  // Both sides named, even by city ("Tampa Bay vs Vegas @ Oct 21"), is ours.
  if ((context.eventDates || context.otherTeamNames) && ourTeamNamed === false && !bothTeamsNamed && parseNameDates(name).length > 0) {
    return 'dated slot for another event';
  }
  // A channel that names a matchup with neither of our teams in it is a
  // different game, whatever league: "(16:00) - Villarreal vs Real Betis -
  // ESPN 3" scored 250 on the ESPN carrier for Lightning @ Golden Knights.
  if ((context.eventDates || context.otherTeamNames) && ourTeamNamed === false && MATCHUP_RE.test(name)) {
    return 'different matchup';
  }
  const others = context.otherTeamNames || [];
  if (others.length > 0 && !bothTeamsNamed) {
    const scrubbed = scrub(name);
    const other = others.find((t) => wordContains(scrubbed, t));
    if (other) return `names ${other}`;
  }
  return null;
}

module.exports = { parseNameDates, eventChannelMismatch };
