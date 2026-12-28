// The seven signals Top accounts ranks on, in weight order, with how each
// reading is said. Weights come from the server; these are only for display.
const CC = {
  'United States': 'US', Canada: 'CA', Ukraine: 'UA', 'Hong Kong': 'HK', Germany: 'DE', France: 'FR',
  'The Netherlands': 'NL', Netherlands: 'NL', 'United Kingdom': 'UK', Colombia: 'CO', Russia: 'RU', Italy: 'IT',
};

const years = (d) => (d >= 365 ? `${(d / 365).toFixed(1)} yr` : `${d} days`);
const ago = (t) => {
  if (!t) return null;
  const h = Math.floor((Date.now() - new Date(t).getTime()) / 36e5);
  return h < 1 ? 'less than an hour ago' : h < 48 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`;
};
const res = (h) => (h >= 2000 ? '4K' : `${h}p`);
const place = (r) => (r.city ? `${r.city}, ${CC[r.country] || r.country}` : r.country || null);

/**
 * Each signal: `label` is what the row shows (null = no reading, `unknown`
 * shows instead); `about` is the hover text: what was measured and how.
 * The labels say the thing itself, not an abbreviation of it (2026-11-25:
 * "Plays 5/5" read as connections, "Room 3 conn" as nothing at all).
 */
export const SIGNALS = [
  {
    key: 'plays', name: 'Channels played', color: '#34d399',
    label: (r) => (r.tested ? `${r.passed}/${r.tested} channels played` : null),
    unknown: 'Not stream-tested',
    about: (r) => (r.tested
      ? `In its stream test, ${r.passed} of the ${r.tested} channels tried played video${r.testedAt ? ` (tested ${ago(r.testedAt)})` : ''}. The share that plays counts most.`
      : 'Never stream-tested, so how well it plays is unknown.'),
  },
  {
    key: 'picture', name: 'Best picture', color: '#22d3ee',
    label: (r) => (r.bestHeight ? `${res(r.bestHeight)} best tested` : null),
    unknown: 'Picture unknown',
    about: (r) => {
      const fourK = r.uhdChannels
        ? ` It lists ${r.uhdChannels.toLocaleString()} 4K channels, and one of them is tried in every test (it only counts here).`
        : ' It lists no 4K channels.';
      return r.bestHeight
        ? `The sharpest channel that played in its stream test was ${res(r.bestHeight)}.${fourK} 4K scores full marks, 1080p a little less.`
        : `No tested channel reported a resolution.${fourK}`;
    },
  },
  {
    key: 'speed', name: 'Start time', color: '#a78bfa',
    label: (r) => (r.medianMs ? `Starts in ${(r.medianMs / 1000).toFixed(1)} s` : null),
    unknown: 'Start time unknown',
    about: (r) => (r.medianMs ? `Typical time from asking for a channel to video arriving, in the test: ${(r.medianMs / 1000).toFixed(1)} s. Under 1 s is best; 6 s or more scores nothing.` : 'The test did not time how fast channels start.'),
  },
  {
    key: 'conns', name: 'Streams at once', color: '#60a5fa',
    label: (r) => (r.connectionsAssumed ? '1 stream at once (MAC)' : r.maxConnections ? `${r.maxConnections} stream${r.maxConnections === 1 ? '' : 's'} at once` : null),
    unknown: 'Streams at once not reported',
    about: (r) => (r.connectionsAssumed
      ? 'A portal (MAC) login never reports a limit and plays one stream at a time per MAC, so it counts as 1. 10 or more scores full marks.'
      : r.maxConnections
      ? `The provider allows ${r.maxConnections} stream${r.maxConnections === 1 ? '' : 's'} at the same time on this account (its max connections). More means more Multi-View tiles from one account; 10 or more scores full marks.`
      : 'The provider does not say how many streams this account may play at once. This has nothing to do with stream testing: portal (MAC) logins never report it, and a few Xtream panels leave it out. Unknown counts neither for nor against it, but trims the score a little.'),
  },
  {
    key: 'time', name: 'Time left', color: '#fbbf24',
    label: (r) => (r.noExpiry ? 'Never expires' : r.daysLeft == null ? null : `${years(r.daysLeft)} left`),
    unknown: 'Expiry unknown',
    about: (r) => (r.noExpiry ? 'The provider reports this account as active with no expiry date: it does not run out. Full marks.' : r.daysLeft == null ? 'The provider lists no expiry date for this account, so how long it lasts is unknown.' : `The subscription runs out in ${years(r.daysLeft)}. A year or more scores full marks.`),
  },
  {
    key: 'usa', name: 'USA channels', color: '#f472b6',
    label: (r) => `${(r.usaChannels || 0).toLocaleString()} USA channels`,
    unknown: 'USA channels unknown',
    about: (r) => `${(r.usaChannels || 0).toLocaleString()} channels sit in USA categories (like "USA | ESPN+" or "US| SPORTS"). 3,000 or more scores full marks.`,
  },
  {
    key: 'near', name: 'Server location', color: '#94a3b8',
    label: (r) => (place(r) ? `Server in ${place(r)}` : null),
    unknown: 'Server location unknown',
    about: (r) => (place(r) ? `The server is in ${place(r)}. US and Canada score full marks, Europe a bit less: nearer servers usually start faster.` : 'Where the server is could not be looked up.'),
  },
];

/** Why a signal has no reading, in words. */
export const unknownWhy = (key, tested = false) => (key === 'time' ? 'expiry not listed'
  : key === 'conns' ? 'provider doesn\'t report connections'
    : key === 'near' ? 'location unknown'
      : tested && key === 'speed' ? 'start time not measured'
        : tested && key === 'picture' ? 'picture not measured' : 'not stream-tested');

export const scoreTone = (s) => (s >= 85 ? 'text-emerald-300' : s >= 70 ? 'text-cyan-300' : 'text-amber-300');

/** Days since the account's stream test, or null when never tested. */
export const testAgeDays = (a, now = Date.now()) => (a.readings?.tested && a.readings.testedAt
  ? Math.floor((now - new Date(a.readings.testedAt).getTime()) / 864e5) : null);

