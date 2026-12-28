/**
 * Shared by every Top accounts theme (2026-12-11): each reading as text plus a
 * grade, so colour means quality everywhere ("is this good?"), not which
 * reading it is. Purple marks the best in the list shown, as on an F1 timing
 * screen; then good, so-so, weak; "unk" when the provider never said.
 *
 * Cut-offs are judgement calls, kept here in one place so a theme never
 * invents its own.
 */

const CC = {
  'United States': 'US', Canada: 'CA', Ukraine: 'UA', 'Hong Kong': 'HK', Germany: 'DE', France: 'FR',
  'The Netherlands': 'NL', Netherlands: 'NL', 'United Kingdom': 'UK', Colombia: 'CO', Russia: 'RU', Italy: 'IT',
};
const NEAR = /United States|Canada/;

export const place = (r) => (r.city ? `${r.city}, ${CC[r.country] || r.country}` : r.country || null);
const shortTime = (d) => (d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`);

/**
 * key -> { name (column/tile label), long (after the number), value(r) for
 * comparing (null = unknown), text(r), grade(value), higher (is bigger better),
 * best (does "best in list" mean anything for it) }.
 */
export const DETAILS = {
  streams: {
    name: 'Streams', long: 'streams at once',
    value: (r) => r.maxConnections ?? null,
    text: (r) => (r.maxConnections == null ? '?' : `${r.maxConnections}`),
    grade: (x) => (x >= 5 ? 'good' : x >= 2 ? 'ok' : 'weak'),
    higher: true, best: true,
  },
  start: {
    name: 'Start', long: 'to start',
    value: (r) => r.medianMs || null,
    text: (r) => (r.medianMs ? `${(r.medianMs / 1000).toFixed(1)}s` : '?'),
    grade: (x) => (x < 1500 ? 'good' : x < 3000 ? 'ok' : 'weak'),
    higher: false, best: true,
  },
  left: {
    name: 'Left', long: 'left',
    value: (r) => (r.noExpiry ? Infinity : r.daysLeft ?? null),
    text: (r) => (r.noExpiry ? '∞' : r.daysLeft == null ? '?' : shortTime(r.daysLeft)),
    grade: (x) => (x >= 365 ? 'good' : x >= 90 ? 'ok' : 'weak'),
    higher: true, best: true,
  },
  played: {
    name: 'Played', long: 'played',
    value: (r) => (r.tested ? r.passed / r.tested : null),
    text: (r) => (r.tested ? `${r.passed}/${r.tested}` : '?'),
    grade: (x) => (x >= 1 ? 'good' : x >= 0.6 ? 'ok' : 'weak'),
    higher: true, best: false,
  },
  picture: {
    name: 'Picture', long: 'best picture',
    value: (r) => r.bestHeight || null,
    text: (r) => (!r.bestHeight ? '?' : r.bestHeight >= 2000 ? '4K' : `${r.bestHeight}p`),
    grade: (x) => (x >= 1080 ? 'good' : x >= 720 ? 'ok' : 'weak'),
    higher: true, best: false,
  },
  usa: {
    name: 'USA', long: 'USA channels',
    value: (r) => r.usaChannels ?? 0,
    text: (r) => ((r.usaChannels || 0) >= 1000 ? `${(r.usaChannels / 1000).toFixed(1)}k` : `${r.usaChannels || 0}`),
    grade: (x) => (x >= 1500 ? 'good' : x >= 300 ? 'ok' : 'weak'),
    higher: true, best: true,
  },
  where: {
    name: 'Where', long: '',
    value: (r) => (r.country ? (NEAR.test(r.country) ? 2 : 1) : null),
    text: (r) => (r.country ? (CC[r.country] || r.country) : '?'),
    grade: (x) => (x === 2 ? 'good' : 'ok'),
    higher: true, best: false,
  },
};

/** The details most themes show, in a fixed order so each sits in the same place every time. */
export const ORDER = ['streams', 'start', 'left', 'played', 'picture', 'usa'];
/** The three checked most, for themes that make a few numbers big. */
export const HEADLINE = ['streams', 'start', 'left'];

/**
 * A grader for one list: grade(key, account) -> 'best' | 'good' | 'ok' | 'weak' | 'unk'.
 * "Best" goes to every account tied for the best value, and only when the list
 * has more than one account to compare.
 */
export function makeGrader(accounts) {
  const best = {};
  for (const [k, d] of Object.entries(DETAILS)) {
    if (!d.best) continue;
    const vals = accounts.map((a) => d.value(a.readings || {})).filter((x) => x != null);
    if (vals.length > 1) best[k] = d.higher ? Math.max(...vals) : Math.min(...vals);
  }
  return (k, a) => {
    const d = DETAILS[k];
    const x = d.value(a.readings || {});
    if (x == null) return 'unk';
    if (best[k] != null && x === best[k]) return 'best';
    return d.grade(x);
  };
}

/** Words for each grade, for screen readers and hover text. */
export const GRADE_WORD = { best: 'best in list', good: 'good', ok: 'so-so', weak: 'weak', unk: 'not reported' };
