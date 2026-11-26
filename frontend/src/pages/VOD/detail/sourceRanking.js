// Strip protocol + trailing slashes from a source URL/name so the host
// reads cleanly as the headline. "http://lordstreams.live/" →
// "lordstreams.live"; nicknames pass through untouched.
const hostOf = (raw) => String(raw || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');

// Container-extension playability. Chrome's <video> element handles
// mp4 universally (H.264/AAC); mkv plays for H.264-in-mkv but fails on
// HEVC; ts (MPEG transport stream) almost never plays natively — it
// silently shows the poster forever, which is what the user keeps
// hitting on CAM-rip movies that ship as .ts. Used both to pick a
// sensible default source and to badge sources visually so the user
// can pick a different account when their default fails.
const CONTAINER_PLAYABILITY = {
  mp4: { rank: 0, label: 'MP4', tone: 'ok' },
  m4v: { rank: 1, label: 'M4V', tone: 'ok' },
  mkv: { rank: 2, label: 'MKV', tone: 'mixed' },
  webm: { rank: 3, label: 'WEBM', tone: 'ok' },
  mov: { rank: 4, label: 'MOV', tone: 'mixed' },
  avi: { rank: 5, label: 'AVI', tone: 'bad' },
  ts: { rank: 6, label: 'TS', tone: 'bad' },
  mpg: { rank: 7, label: 'MPG', tone: 'bad' },
  flv: { rank: 8, label: 'FLV', tone: 'bad' }
};

// Account health, as classified by the backend (utils/sourceHealth.js).
// Two tones only: rose for "this will not play" (expired / failing), amber
// for "it might, and here's the caveat" (throttled / unstable). The label
// carries the distinction; a third hue would just dilute the first two.
const HEALTH_THEME = {
  expired:   { tone: 'bad',  ring: 'ring-rose-500/25',  text: 'text-rose-300',  bg: 'bg-rose-500/[0.08]' },
  failing:   { tone: 'bad',  ring: 'ring-rose-500/25',  text: 'text-rose-300',  bg: 'bg-rose-500/[0.08]' },
  throttled: { tone: 'warn', ring: 'ring-amber-500/25', text: 'text-amber-300', bg: 'bg-amber-500/[0.08]' },
  unstable:  { tone: 'warn', ring: 'ring-amber-500/25', text: 'text-amber-300', bg: 'bg-amber-500/[0.08]' }
};

// Older API responses (or a cached page) have no `health` — fall back to the
// account_status tag the card used to show so nothing regresses to blank.
const healthOf = (source) => {
  if (source?.health) return source.health;
  const status = String(source?.source_account_status || '').trim();
  if (status && !['active', 'ok', 'good'].includes(status.toLowerCase())) {
    return { status: 'unstable', label: status.toUpperCase(), reason: `Provider reports this account as "${status}"`, playable: true };
  }
  return { status: 'ok', label: null, reason: '', playable: true };
};

// 0 = healthy, 1 = usable with a caveat, 2 = known dead. Lower is better.
const healthRank = (source) => {
  const h = healthOf(source);
  if (!h.playable) return 2;
  return h.status === 'ok' ? 0 : 1;
};

const PLAY_RANK = { works: 0, untested: 1, fails: 2 };

const SLOT_RANK = { free: 0, unknown: 1, full: 2, refused: 3 };

// slots: { [sourceId]: { state } } from /api/vod/slots, when known.
const rankSources = (sources, slots = null) => {
  if (!sources || !sources.length) return [];
  // Health outranks container: a .mp4 on an expired account plays worse than
  // a .ts on a live one. Within the same health tier, sort by container
  // playability rank (lower is better), keeping added_at order as the
  // tiebreaker via the original index.
  // 2026-11-25: an account whose stream test passed recently (play_state from
  // the backend, routes/vod/detail.js) outranks everything else; one that failed
  // its test goes last.
  const scored = sources.map((s, i) => {
    const ext = String(s.container_extension || '').toLowerCase();
    const rank = CONTAINER_PLAYABILITY[ext]?.rank ?? 99;
    const bad = CONTAINER_PLAYABILITY[ext]?.tone === 'bad' ? 1 : 0;
    // MP4/M4V usually play as they are, so the browser's own timeline seeks them; others
    // (MKV, MOV) often need the server to convert, which can't seek natively.
    const direct = ext === 'mp4' || ext === 'm4v' ? 0 : 1;
    // Free slot first (2026-11-26): shared accounts full with other people starve an extra connection.
    const slot = SLOT_RANK[slots?.[s.source_id]?.state] ?? 1;
    return { s, i, rank, bad, direct, slot, hr: healthRank(s), pr: PLAY_RANK[s.play_state] ?? 1, ms: s.test_ms ?? Infinity };
  });
  // Among accounts that play: a file that plays as-is (and so seeks) first, then the faster
  // start. Speed first put an AC3 MKV first (1.5 s start), which the server had to convert
  // and so couldn't fast-forward (2026-11-25); a stalling copy falls back to the next anyway.
  scored.sort((a, b) => a.pr - b.pr || a.slot - b.slot || a.hr - b.hr || a.bad - b.bad || a.direct - b.direct || a.ms - b.ms || a.rank - b.rank || a.i - b.i);
  return scored.map((x) => x.s);
};

const pickPlayableSource = (sources, slots = null) => rankSources(sources, slots)?.[0] || null;

// Type-color mapping — matches the rest of the app (multi-view rail,
// channel picker rail, etc.). xtream=sky, stalker=violet, m3u=emerald.
const TYPE_THEME = {
  xtream:  { dot: 'bg-sky-400',     rail: 'from-sky-400 to-blue-500',         label: 'XTREAM'  },
  stalker: { dot: 'bg-violet-400',  rail: 'from-violet-400 to-purple-500',    label: 'STALKER' },
  m3u:     { dot: 'bg-emerald-400', rail: 'from-emerald-400 to-teal-500',     label: 'M3U'     },
  default: { dot: 'bg-slate-500',   rail: 'from-slate-500 to-slate-600',      label: 'SOURCE'  }
};

export {
  rankSources,
  hostOf,
  CONTAINER_PLAYABILITY,
  HEALTH_THEME,
  healthOf,
  healthRank,
  pickPlayableSource,
  TYPE_THEME
};
