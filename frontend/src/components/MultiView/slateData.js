import { useCallback, useEffect, useRef, useState } from 'react';

// Shared helpers for today's ESPN slate: Today's Slate drawer, the Lineup
// shelf under the wall, and the per-tile score line all read the same
// events and the same status rules.

export function getToken() {
  return (
    localStorage.getItem('auth_token') ||
    sessionStorage.getItem('token') ||
    localStorage.getItem('token')
  );
}

export function statusKindOf(event) {
  if (event.is_live) return 'live';
  const sType = String(event.status_type || '').toUpperCase();
  const gStat = String(event.game_status || '').toUpperCase();
  // Soccer reports a finished match as STATUS_FULL_TIME / "Full Time" (and
  // after-extra-time / penalties), NOT STATUS_FINAL — so the old FINAL-only
  // check mislabeled a finished World Cup game as "scheduled". Treat all of
  // those terminal states as final.
  if (
    sType.includes('FINAL') || sType.includes('FULL_TIME') || sType.includes('PLAY_COMPLETE') || sType.includes('POST') ||
    ['FULL TIME', 'FT', 'FINAL', 'COMPLETED'].includes(gStat) || gStat.includes('AET')
  ) return 'final';
  return 'scheduled';
}

export function formatLocalTime(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit'
    });
  } catch {
    return '—';
  }
}

// Local-date YYYY-MM-DD anchor so the backend filters on the user's
// calendar day, not the server's. toISOString() would shift by the
// timezone offset; build the string from the Date object's local parts.
export function localDateString(d = new Date()) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function teamMonogram(name) {
  if (!name) return '??';
  // Words to ignore when picking initials — sport leagues sprinkle
  // these everywhere and they're never the distinguishing token.
  const STOP = /^(the|of|fc|cf|sc|ac|cd|de|los|las|le|la|el|al|at|vs)$/i;
  const words = String(name)
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !STOP.test(w));
  if (words.length === 0) return name.slice(0, 2).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.map((w) => w[0]).join('').slice(0, 3).toUpperCase();
}

export function teamHue(name) {
  if (!name) return 200;
  // Cheap hash → hue. Same input always yields same color so the
  // user's Texas Rangers tile is stable across renders/sessions.
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return Math.abs(h) % 360;
}

// The game's state as a short clock line: "3rd 13:06", "7:30 PM", "Final".
export function gameClockLine(event) {
  const kind = statusKindOf(event);
  if (kind === 'scheduled') return formatLocalTime(event.event_start);
  if (kind === 'final') return 'Final';
  // A game counted live from its time window can still carry ESPN's
  // "Scheduled" status text; don't print that under a LIVE badge.
  const clock = String(event.game_clock || event.game_status || '').trim();
  return clock && !/^scheduled$/i.test(clock) ? clock : 'Live';
}

export const hasTeams = (event) => {
  const placeholder = (t) => !t || ['unknown', 'tbd', 'tba', 'n/a', 'na'].includes(String(t).trim().toLowerCase());
  return !placeholder(event.home_team) && !placeholder(event.away_team);
};

// ─── Play-search progress ─────────────────────────────────────────────
// search-channel streams NDJSON progress lines; fold each into one state
// object. Order: 'start' (budget), the TV-guide pre-pass (lines with note
// 'epg-first'), then per batch 'querying' → 'fetched' → 'probing' (names
// about to be tested) → 'tested'.
export function reduceSearchProgress(p, msg) {
  const now = Date.now();
  const epg = msg.note === 'epg-first';
  switch (msg.phase) {
    case 'start':
      return { ...p, maxBatches: msg.maxBatches, epgFirst: Boolean(msg.epgFirst), step: msg.epgFirst ? 'guide' : 'find' };
    case 'querying':
      if (epg) return { ...p, step: 'guide' };
      return {
        ...p,
        step: 'find',
        batch: msg.batch || p.batch,
        firstBatchAt: p.firstBatchAt || now,
        tested: msg.tested ?? p.tested,
        probing: null,
        position: 0,
        batchTotal: 0
      };
    case 'fetched':
      return epg ? { ...p, step: 'guide' } : { ...p, step: 'test', batch: msg.batch || p.batch };
    case 'probing':
      return {
        ...p,
        step: epg ? 'guide' : 'test',
        batch: epg ? p.batch : (msg.batch || p.batch),
        probing: (msg.names || []).map((n) => String(n).trim()).filter(Boolean),
        position: msg.position || 0,
        batchTotal: epg ? p.batchTotal : (msg.total || 0),
        tested: msg.tested ?? p.tested
      };
    case 'tested':
      return { ...p, tested: msg.tested ?? p.tested };
    // The Lineup shelf's Play pipeline: which stage it is on (search,
    // refresh, station), and the listings refresh's own progress.
    case 'stage':
      return {
        ...p,
        stage: msg.stage,
        via: msg.via ?? null,
        retry: msg.retry ?? p.retry,
        ...(msg.stage === 'search' ? { step: 'starting', batch: 0, maxBatches: undefined, firstBatchAt: undefined, probing: null } : {})
      };
    case 'refreshing':
      return { ...p, refreshSource: msg.source, refreshDone: msg.done, refreshOf: msg.of };
    default:
      return p;
  }
}

// Read an NDJSON response line by line.
export async function readNdjson(response, onLine) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let last = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try { last = JSON.parse(line); onLine?.(last); } catch { /* partial or bad line */ }
    }
  }
  return last;
}

// Broadcasters that are streaming services, not channels an IPTV list
// carries under that name: playing "the station" only works for real
// networks (ESPN, ESPN2, beIN Sports, TNT, CBSSN…).
const STREAMING_ONLY_RE = /espn\s*\+|espn\+|espn unlimited|paramount|peacock|accnx|b1g\+|sec\+|youtube|league pass|mlb\.tv|nhl power|dazn|apple tv|prime video|netflix|hbo max|^max$|disney\+|fubo|flo|\.com\b|\bapp\b|nfl\+|victory|kayo|sling|ppv|tsn\+|sn\+|sn360|pluto|tubi/i;
export const isLinearStation = (b) => Boolean(b) && !STREAMING_ONLY_RE.test(String(b).trim());

export const formatClock = (ms) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

// Upper bound on time left: average time per completed batch times the
// batches still allowed. A ceiling, not a forecast — the search stops at the
// first working stream — so it reads "≤".
export function remainingEstimate(p, now) {
  if (!p.maxBatches || !p.firstBatchAt || p.batch < 2) return null;
  const completed = p.batch - 1;
  return ((now - p.firstBatchAt) / completed) * Math.max(0, p.maxBatches - completed);
}

/**
 * Today's slate, refreshed on an interval while the page is visible.
 * One instance on the Multi-View page feeds the Lineup shelf and the tile
 * score lines, so they never disagree.
 */
export function useTodaySlate({ intervalMs = 60000, enabled = true } = {}) {
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    const token = getToken();
    if (!token || inFlight.current) return;
    inFlight.current = true;
    try {
      const resp = await fetch(`/api/live-events/today?date=${localDateString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) throw new Error(data?.error || `HTTP ${resp.status}`);
      setEvents(data.events || []);
      setError(null);
    } catch (err) {
      setError(err.message || 'Could not load today\'s games');
    } finally {
      inFlight.current = false;
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    refresh();
    const t = setInterval(() => {
      if (!document.hidden) refresh();
    }, intervalMs);
    return () => clearInterval(t);
  }, [enabled, intervalMs, refresh]);

  return { events, error, loaded, refresh };
}
