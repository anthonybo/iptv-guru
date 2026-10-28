import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  statusKindOf,
  gameClockLine,
  hasTeams,
  teamMonogram,
  formatLocalTime,
  reduceSearchProgress,
  formatClock,
  remainingEstimate
} from './slateData';
import { TeamMark, teamArtOf, teamWash } from './TeamArt';

/**
 * Lineup shelf — the Lineup Wall direction's signature: the wall you watch
 * sits above the shelf you choose from. Today's live games, what starts
 * soon, and your favorites, as rows of same-ratio cards; the card you land
 * on grows and says what it is while the other rows dim.
 *
 * Three sizes, chosen by the viewer and remembered (useMultiViewChrome):
 *   'rows' — all three rows
 *   'row'  — one row behind tabs
 *   'bar'  — a thin "Live now" bar with chips; the most picture
 */

export const LW = {
  ground: '#0e0f12',
  surface: '#1a1c22',
  raised: '#23262e',
  line: 'rgba(255,255,255,0.08)',
  text: '#f4f4f5',
  dim: '#a1a1aa',
  faint: '#71717a',
  live: '#e50914'
};

const STARTING_SOON_HOURS = 12;

// Short league label for events with no teams (tennis, golf, racing).
function leagueShort(event) {
  const name = String(event.league_name || event.sport_type || '').trim();
  const known = name.match(/\b(ATP|WTA|PGA|LPGA|LIV|NASCAR|F1|IndyCar|UFC|MLB|NBA|NHL|NFL|MLS)\b/i);
  if (known) return known[1].toUpperCase();
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || 'EVT';
}

// Chip label for a league filter: the familiar abbreviation when there is
// one, otherwise the league's own name ("Copa Sudamericana").
const LEAGUE_LABELS = [
  [/\bnhl\b/i, 'NHL'], [/\bwnba\b/i, 'WNBA'], [/\bnba\b/i, 'NBA'], [/\bnfl\b/i, 'NFL'], [/\bmlb\b/i, 'MLB'], [/\bmls\b|major league soccer/i, 'MLS'],
  [/ncaaf|college football/i, 'College Football'], [/men'?s college basketball|ncaam/i, 'College Hoops'],
  [/ncaa men'?s soccer/i, 'College Soccer'], [/ncaa women'?s soccer/i, "Women's Soccer"],
  [/women'?s volleyball/i, 'Volleyball'], [/women'?s college basketball|ncaaw/i, "Women's Hoops"], [/premier league/i, 'Premier League'], [/champions league/i, 'Champions League'],
  [/europa league/i, 'Europa League'], [/\bufc\b|\bmma\b/i, 'UFC'], [/\bpga\b|golf/i, 'Golf'], [/\batp\b|\bwta\b|tennis/i, 'Tennis']
];
export function leagueLabel(event) {
  const name = String(event.league_name || event.sport_type || '').trim();
  for (const [re, label] of LEAGUE_LABELS) if (re.test(name)) return label;
  return name || 'Other';
}

function LeagueChips({ leagues, value, onChange }) {
  if (leagues.length < 2) return null;
  const chip = (id, label, count) => {
    const on = value === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => onChange(id)}
        aria-pressed={on}
        className="flex-shrink-0 inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[12px] font-semibold whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 transition-colors"
        style={{ background: on ? LW.text : 'rgba(255,255,255,0.08)', color: on ? LW.ground : LW.dim }}
      >
        {label}{count != null && <span className="tabular-nums font-normal" style={{ opacity: 0.7 }}>{count}</span>}
      </button>
    );
  };
  return (
    <div role="group" aria-label="Filter by league" className="min-w-0 flex items-center gap-1.5 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
      {chip('all', 'All')}
      {leagues.map(([label, count]) => chip(label, label, count))}
    </div>
  );
}

function EventMark({ event, size = 34 }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center flex-shrink-0 font-bold tracking-wide"
      style={{ minWidth: size, height: size, padding: '0 6px', borderRadius: 6, background: LW.raised, boxShadow: `inset 0 0 0 1px ${LW.line}`, color: LW.text, fontSize: size >= 34 ? 11 : 9 }}
    >
      {leagueShort(event)}
    </span>
  );
}

// Both teams' marks, or the event's league mark when there are no teams.
function Marks({ event, size, vsSize = 10 }) {
  if (!hasTeams(event)) return <EventMark event={event} size={size} />;
  return (
    <span className="flex items-center gap-2.5 flex-shrink-0">
      <TeamMark name={event.away_team} art={teamArtOf(event, 'away')} size={size} />
      {vsSize > 0 && <span className="font-semibold" style={{ color: LW.dim, fontSize: vsSize }}>vs</span>}
      <TeamMark name={event.home_team} art={teamArtOf(event, 'home')} size={size} />
    </span>
  );
}

// A large, faded copy of the home team's logo behind the card: the
// artwork a streaming title card would carry, from what ESPN gives us.
function Watermark({ event }) {
  const logo = teamArtOf(event, 'home')?.logo || teamArtOf(event, 'away')?.logo;
  if (!logo) return null;
  return (
    <img
      src={logo}
      alt=""
      aria-hidden="true"
      loading="lazy"
      className="pointer-events-none absolute -right-6 -bottom-8 w-40 h-40 object-contain"
      style={{ opacity: 0.09, filter: 'grayscale(0.2)' }}
      onError={(e) => { e.currentTarget.style.display = 'none'; }}
    />
  );
}

function LiveBadge({ small = false }) {
  return (
    <span
      className="inline-flex items-center font-bold uppercase tracking-wider text-white"
      style={{ background: LW.live, borderRadius: 3, fontSize: small ? 9 : 10, padding: small ? '1px 5px' : '2px 6px', lineHeight: 1.3 }}
    >
      Live
    </span>
  );
}

function IconChevron({ dir = 'down' }) {
  const d = { down: 'M6 9l6 6 6-6', up: 'M18 15l-6-6-6 6', right: 'M9 6l6 6-6 6', left: 'M15 6l-6 6 6 6' }[dir];
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function IconPlay() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
  );
}

// One row vs all rows, for the shelf's size toggle.
function IconRows({ one = false }) {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      {one ? <path d="M4 12h16" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
    </svg>
  );
}

function ShelfButton({ onClick, children, title, active = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-[12px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
      style={{ color: active ? LW.text : LW.dim, background: active ? LW.raised : 'transparent' }}
      onMouseEnter={(e) => { e.currentTarget.style.color = LW.text; e.currentTarget.style.background = LW.raised; }}
      onMouseLeave={(e) => { e.currentTarget.style.color = active ? LW.text : LW.dim; e.currentTarget.style.background = active ? LW.raised : 'transparent'; }}
    >
      {children}
    </button>
  );
}

// The Play pipeline's stages, in order. "guide" and "channels" are the two
// halves of the search stage; the listings refresh and the station only run
// when the stages before them found nothing.
const STAGES = [
  { id: 'guide', label: 'Guide' },
  { id: 'channels', label: 'Channels' },
  { id: 'refresh', label: 'Refresh' },
  { id: 'station', label: 'Station' }
];
function stageIndex(p) {
  if (p.stage === 'station') return 3;
  if (p.stage === 'refresh') return 2;
  return p.step === 'find' || p.step === 'test' ? 1 : 0;
}
function stageDetail(p, now) {
  if (p.stage === 'station') return `Trying the ${p.via} channel`;
  if (p.stage === 'refresh') {
    return p.refreshSource
      ? `Refreshing today's listings · account ${Math.min((p.refreshDone || 0) + 1, p.refreshOf || 3)} of ${p.refreshOf || 3}`
      : "Nothing named for today yet · refreshing today's listings";
  }
  if (p.step === 'guide' || p.step === 'starting' || !p.step) return p.retry ? 'Searching the refreshed listings' : 'Checking what the TV guide says is airing it';
  const parts = [`Batch ${p.batch || 1}${p.maxBatches ? ` of ${p.maxBatches}` : ''}`, `${p.tested || 0} tested`];
  const left = remainingEstimate(p, now);
  if (left != null) parts.push(`≤${formatClock(left)} left`);
  return parts.join(' · ');
}

// Play progress on the card: a four-stage stepper while it works, a band
// along the bottom once it has an outcome.
function CardProgress({ progress, now, onCancel, onRetry, compact = false }) {
  const r = progress.result;
  const elapsed = formatClock((progress.finishedAt || now) - progress.startedAt);
  if (r) {
    const tone = r.success ? '#4ade80' : r.cancelled ? LW.dim : '#f87171';
    // The outcome sits in a band along the bottom, never over the whole
    // card: the card stays readable, hoverable and playable again.
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-2 px-3 py-1.5 rounded-b-[inherit]" style={{ background: 'rgba(14,15,18,0.9)' }}>
        <span className="text-[11.5px] font-semibold whitespace-nowrap" style={{ color: tone }}>
          {r.success ? 'On the wall' : r.cancelled ? 'Cancelled' : 'No working stream'}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] tabular-nums" style={{ color: LW.dim }}>
          {r.success ? `${String(r.channelName || '').trim()}` : `${r.tested ?? progress.tested ?? 0} tested · ${elapsed}`}
        </span>
        {!r.success && onRetry && (
          <button type="button" onClick={onRetry} className="pointer-events-auto flex-shrink-0 text-[11px] font-semibold underline underline-offset-2" style={{ color: LW.text }}>
            Try again
          </button>
        )}
      </div>
    );
  }
  const at = stageIndex(progress);
  const probing = progress.stage === 'search' && progress.step === 'test' && progress.probing?.[0];
  return (
    <div className={`absolute inset-0 flex flex-col justify-center ${compact ? 'gap-1 px-3' : 'gap-1.5 px-4'} rounded-[inherit]`} style={{ background: 'rgba(14,15,18,0.94)' }} role="status" aria-live="polite">
      <div className="flex items-center gap-2">
        <svg className="animate-spin flex-shrink-0" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ color: LW.text }}>
          <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" opacity="0.25" />
          <path fill="currentColor" opacity="0.85" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
        <span className="text-[12.5px] font-semibold" style={{ color: LW.text }}>Finding a stream</span>
        <span className="text-[11.5px] tabular-nums" style={{ color: LW.dim }}>{elapsed}</span>
        <span className="flex-1" />
        <button type="button" onClick={onCancel} className="text-[11px] font-semibold underline underline-offset-2" style={{ color: LW.text }}>Cancel</button>
      </div>
      {!compact && (
        <ol className="grid grid-cols-4 gap-1" aria-label="Steps">
          {STAGES.map((s, i) => (
            <li key={s.id} className="min-w-0" aria-current={i === at ? 'step' : undefined}>
              <span className="block h-1 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.1)' }}>
                <span
                  className={`block h-full rounded-full ${i === at ? 'animate-pulse' : ''}`}
                  style={{ width: i <= at ? '100%' : '0%', background: i < at ? LW.dim : LW.text, transition: 'width 300ms cubic-bezier(0.16, 1, 0.3, 1)' }}
                />
              </span>
              <span className="block mt-1 text-[10.5px] font-semibold truncate" style={{ color: i === at ? LW.text : i < at ? LW.dim : LW.faint }}>{s.label}</span>
            </li>
          ))}
        </ol>
      )}
      <span className="text-[11px] tabular-nums truncate" style={{ color: LW.dim }}>
        {compact ? `${STAGES[at].label} · ` : ''}{stageDetail(progress, now)}
      </span>
      {probing && !compact && (
        <span className="text-[11px] truncate" style={{ color: LW.faint }} title={progress.probing[0]}>Testing {progress.probing[0]}</span>
      )}
    </div>
  );
}

function GameCard({ event, focused, onFocus, onPlay, onWall, progress, now, onCancel, compact = false }) {
  const kind = statusKindOf(event);
  const teams = hasTeams(event);
  const title = teams ? `${event.away_team} vs ${event.home_team}` : (event.event_name || 'Live event');
  const score = kind !== 'scheduled' && teams && (event.away_score != null || event.home_score != null)
    ? `${event.away_score ?? 0} - ${event.home_score ?? 0}` : null;
  const carrier = Array.isArray(event.broadcasts) && event.broadcasts.length > 0 ? event.broadcasts[0] : null;
  // The focused card never outgrows its row (a phone screen beside the app sidebar).
  const width = compact ? 272 : focused ? 'min(440px, calc(100% - 8px))' : 228;
  const height = compact ? 64 : 128;

  return (
    <div
      role="listitem"
      onMouseEnter={onFocus}
      className="relative flex-shrink-0 transition-[transform,box-shadow] duration-300"
      style={{ width, height, transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)', transform: focused && !compact ? 'translateY(-3px)' : 'none' }}
    >
      <button
        type="button"
        onMouseEnter={onFocus}
        onFocus={onFocus}
        onClick={onPlay}
        aria-label={`${title}, ${gameClockLine(event)}${carrier ? `, on ${carrier}` : ''}${onWall ? ', on the wall' : ''}. Play`}
        className="group/card relative w-full h-full text-left rounded-lg overflow-hidden focus:outline-none"
        style={{
          background: teamWash(event, focused ? LW.raised : LW.surface),
          boxShadow: focused
            ? `0 0 0 2px ${LW.live}, 0 10px 24px -10px rgba(0,0,0,0.8)`
            : `inset 0 0 0 1px ${LW.line}`
        }}
      >
        {compact ? (
          <div className="flex items-center gap-3 h-full px-3">
            <Marks event={event} size={36} vsSize={0} />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold truncate" style={{ color: LW.text }}>{title}</span>
              <span className="block text-[12px] tabular-nums" style={{ color: LW.dim }}>
                {kind === 'scheduled' ? `Today ${formatLocalTime(event.event_start)}` : gameClockLine(event)}
              </span>
            </span>
          </div>
        ) : focused ? (
          <div className="relative flex items-center gap-4 h-full px-5">
            <Watermark event={event} />
            <Marks event={event} size={60} vsSize={12} />
            <span className="relative min-w-0 flex-1">
              <span className="block text-[17px] font-semibold leading-tight truncate" style={{ color: LW.text }}>{title}</span>
              <span className="block text-[13px] mt-1 tabular-nums truncate" style={{ color: LW.dim }}>
                {score ? `${score} · ` : ''}{gameClockLine(event)}{carrier ? ` · ${carrier}` : ''}
              </span>
              <span
                className="mt-2.5 inline-flex items-center gap-1.5 h-7 px-3 rounded-md text-[12.5px] font-semibold"
                style={{ background: onWall ? LW.raised : LW.text, color: onWall ? LW.text : LW.ground }}
              >
                <IconPlay /> {onWall ? 'Add another feed' : 'Play'}
              </span>
            </span>
          </div>
        ) : (
          <div className="relative flex flex-col items-center justify-center h-full gap-1.5 px-3">
            <Watermark event={event} />
            <Marks event={event} size={44} />
            {score
              ? <span className="relative text-[22px] font-bold tabular-nums leading-none" style={{ color: LW.text }}>{score}</span>
              : !teams && <span className="text-[12px] font-semibold text-center leading-tight line-clamp-1" style={{ color: LW.text }}>{title}</span>}
            <span className="relative text-[12px] tabular-nums" style={{ color: LW.dim }}>{gameClockLine(event)}</span>
          </div>
        )}
        <span className="absolute top-2 right-2 flex items-center gap-1">
          {onWall && (
            <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-px rounded" style={{ background: 'rgba(255,255,255,0.12)', color: LW.text }}>
              On wall
            </span>
          )}
          {kind === 'live' && !compact && <LiveBadge small />}
        </span>
      </button>
      {progress && <CardProgress progress={progress} now={now} onCancel={onCancel} onRetry={onPlay} compact={compact} />}
    </div>
  );
}

function FavoriteCard({ fav, focused, onFocus, onPlay, onWall }) {
  const name = String(fav.name || '').trim();
  return (
    <div role="listitem" className="relative flex-shrink-0" style={{ width: 236, height: 80 }}>
      <button
        type="button"
        onMouseEnter={onFocus}
        onFocus={onFocus}
        onClick={onPlay}
        aria-label={`${name}${onWall ? ', on the wall' : ''}. Play`}
        className="relative w-full h-full rounded-lg overflow-hidden text-left focus:outline-none"
        style={{
          background: LW.surface,
          boxShadow: focused ? `0 0 0 2px ${LW.live}` : `inset 0 0 0 1px ${LW.line}`
        }}
      >
        {/* The channel's logo is the only artwork a channel carries: blown
            up and blurred behind as the card's colour, sharp on top. */}
        {fav.logo && (
          <img src={fav.logo} alt="" aria-hidden="true" loading="lazy" className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-150" style={{ filter: 'blur(22px) saturate(1.4)', opacity: 0.45 }} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
        )}
        <span className="absolute inset-0" style={{ background: 'linear-gradient(to top, rgba(14,15,18,0.92), rgba(14,15,18,0.35) 70%, rgba(14,15,18,0.2))' }} aria-hidden="true" />
        <span className="relative flex items-center gap-3 h-full px-3">
          {fav.logo ? (
            <img src={fav.logo} alt="" loading="lazy" className="w-12 h-12 object-contain flex-shrink-0" style={{ filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.6))' }} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
          ) : (
            <TeamMark name={name} size={40} />
          )}
          <span className="min-w-0 flex-1 text-[13px] font-semibold leading-snug line-clamp-2" style={{ color: LW.text }} title={name}>{name}</span>
        </span>
        <span className="absolute top-2 right-2">
          {onWall
            ? <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-px rounded" style={{ background: 'rgba(255,255,255,0.16)', color: LW.text }}>On wall</span>
            : null}
        </span>
      </button>
    </div>
  );
}

function Row({ title, count, onSeeAll, dimmed, children, emptyText, extra, filters }) {
  const scroller = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const nudge = (dir) => scroller.current?.scrollBy({ left: dir * 480, behavior: 'smooth' });
  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  const childCount = React.Children.count(children);
  useEffect(() => {
    measure();
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, childCount]);
  return (
    <section className="transition-opacity duration-300" style={{ opacity: dimmed ? 0.45 : 1 }} aria-label={title}>
      <div className="flex items-center gap-2 mb-2">
        <h3 className="flex-shrink-0 text-[15px] font-semibold" style={{ color: LW.text }}>{title}</h3>
        {count != null && <span className="flex-shrink-0 text-[12px] tabular-nums" style={{ color: LW.faint }}>{count}</span>}
        {filters && <span className="min-w-0 ml-2 flex">{filters}</span>}
        <span className="flex-1" />
        {onSeeAll && (
          <button type="button" onClick={onSeeAll} className="flex-shrink-0 whitespace-nowrap text-[12px] font-medium inline-flex items-center gap-0.5 hover:underline" style={{ color: LW.dim }}>
            See all <IconChevron dir="right" />
          </button>
        )}
        {extra}
      </div>
      <div className="relative group/row">
        <div ref={scroller} onScroll={measure} role="list" className="flex gap-3 overflow-x-auto -mx-1 px-1 pb-1.5 pt-1.5" style={{ scrollbarWidth: 'none', overscrollBehaviorX: 'contain' }}>
          {children}
          {React.Children.count(children) === 0 && (
            <span className="text-[12.5px] py-3" style={{ color: LW.faint }}>{emptyText}</span>
          )}
        </div>
        {childCount > 0 && (
          <>
            {edges.left && <button type="button" aria-label={`Scroll ${title} left`} onClick={() => nudge(-1)} className="absolute left-0 top-1 bottom-1 w-8 hidden group-hover/row:flex items-center justify-center rounded-l-lg" style={{ background: 'linear-gradient(90deg, rgba(14,15,18,0.95), transparent)', color: LW.text }}><IconChevron dir="left" /></button>}
            {edges.right && <button type="button" aria-label={`Scroll ${title} right`} onClick={() => nudge(1)} className="absolute right-0 top-1 bottom-1 w-8 hidden group-hover/row:flex items-center justify-center rounded-r-lg" style={{ background: 'linear-gradient(270deg, rgba(14,15,18,0.95), transparent)', color: LW.text }}><IconChevron dir="right" /></button>}
          </>
        )}
      </div>
    </section>
  );
}

const LineupShelf = ({
  mode = 'rows',
  onModeChange,
  events = [],
  favorites = [],
  streams = [],
  onPlayEvent,
  onPlayFavorite,
  onOpenSlate,
  onOpenFavorites
}) => {
  const [tab, setTab] = useState('live');
  const [focusKey, setFocusKey] = useState(null);
  const [searches, setSearches] = useState({}); // event_id -> progress
  const [now, setNow] = useState(() => Date.now());
  const controllers = useRef({});

  const wallEventIds = useMemo(() => new Set(streams.map((s) => s.espnEventId).filter(Boolean)), [streams]);
  const wallKeys = useMemo(() => new Set(streams.map((s) => `${s.sourceId}_${s.id}`)), [streams]);

  const [league, setLeague] = useState('all');
  const { live: allLive, soon: allSoon } = useMemo(() => {
    const t = Date.now();
    const horizon = t + STARTING_SOON_HOURS * 3600 * 1000;
    const byStart = (a, b) => new Date(a.event_start) - new Date(b.event_start);
    return {
      live: events.filter((e) => statusKindOf(e) === 'live').sort((a, b) => (hasTeams(b) - hasTeams(a)) || byStart(a, b)),
      soon: events.filter((e) => {
        if (statusKindOf(e) !== 'scheduled') return false;
        const s = new Date(e.event_start).getTime();
        return s >= t - 15 * 60 * 1000 && s <= horizon;
      }).sort(byStart)
    };
  }, [events]);

  // League chips: the leagues playing now or soon, most games first. The
  // filter narrows both Live now and Starting soon.
  const leagues = useMemo(() => {
    const counts = new Map();
    for (const e of [...allLive, ...allSoon]) counts.set(leagueLabel(e), (counts.get(leagueLabel(e)) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [allLive, allSoon]);
  const activeLeague = league !== 'all' && leagues.some(([l]) => l === league) ? league : 'all';
  const live = activeLeague === 'all' ? allLive : allLive.filter((e) => leagueLabel(e) === activeLeague);
  const soon = activeLeague === 'all' ? allSoon : allSoon.filter((e) => leagueLabel(e) === activeLeague);
  const leagueChips = <LeagueChips leagues={leagues} value={activeLeague} onChange={setLeague} />;

  const favs = useMemo(() => (favorites || []).filter((f) => f && f.name), [favorites]);

  // A card is always focused, so the shelf always shows one game in full.
  const defaultKey = live[0] ? `live:${live[0].event_id}` : soon[0] ? `soon:${soon[0].event_id}` : null;
  const activeKey = focusKey || defaultKey;
  const activeRow = activeKey ? activeKey.split(':')[0] : 'fav';

  const searching = Object.values(searches).some((p) => !p.result);
  useEffect(() => {
    if (!searching) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [searching]);

  // Play runs the whole pipeline (search, refresh listings, station) and
  // reports each stage to the card's stepper.
  const playEvent = useCallback(async (event) => {
    if (!onPlayEvent || controllers.current[event.event_id]) return;
    const controller = new AbortController();
    controllers.current[event.event_id] = controller;
    const id = event.event_id;
    setSearches((s) => ({ ...s, [id]: { event, startedAt: Date.now(), stage: 'search', step: 'starting', tested: 0 } }));
    const onProgress = (msg) => setSearches((s) => (s[id] && !s[id].result ? { ...s, [id]: reduceSearchProgress(s[id], msg) } : s));
    try {
      const result = await onPlayEvent(event, controller.signal, onProgress);
      const outcome = result && typeof result === 'object' ? result : { success: Boolean(result) };
      setSearches((s) => ({ ...s, [id]: { ...(s[id] || {}), finishedAt: Date.now(), result: outcome } }));
      // Let the outcome read for a moment, then clear a success; keep a failure until retried.
      if (outcome.success) setTimeout(() => setSearches((s) => { const { [id]: _done, ...rest } = s; return rest; }), 4000);
    } finally {
      delete controllers.current[event.event_id];
    }
  }, [onPlayEvent]);

  const cancel = (event) => controllers.current[event.event_id]?.abort();

  // A game being searched (or just searched) keeps its card even if the
  // slate moves it out of Live now meanwhile (it ended mid-search), so
  // its progress and outcome never vanish.
  const liveIds = new Set(live.map((e) => e.event_id));
  const soonIds = new Set(soon.map((e) => e.event_id));
  // A failed search of a game that has left the slate stays a minute, then goes.
  const pinned = Object.values(searches)
    .filter((p) => !p.finishedAt || Date.now() - p.finishedAt < 60000)
    .map((p) => p.event)
    .filter((e) => e && !liveIds.has(e.event_id) && !soonIds.has(e.event_id));
  const liveCards = [...pinned, ...live].map((e) => (
    <GameCard
      key={e.event_id}
      event={e}
      focused={activeKey === `live:${e.event_id}`}
      onFocus={() => setFocusKey(`live:${e.event_id}`)}
      onPlay={() => playEvent(e)}
      onWall={wallEventIds.has(e.event_id)}
      progress={searches[e.event_id]}
      now={now}
      onCancel={() => cancel(e)}
    />
  ));
  const soonCards = soon.map((e) => (
    <GameCard
      key={e.event_id}
      compact
      event={e}
      focused={activeKey === `soon:${e.event_id}`}
      onFocus={() => setFocusKey(`soon:${e.event_id}`)}
      onPlay={() => playEvent(e)}
      onWall={wallEventIds.has(e.event_id)}
      progress={searches[e.event_id]}
      now={now}
      onCancel={() => cancel(e)}
    />
  ));
  const favCards = favs.map((f) => (
    <FavoriteCard
      key={f.id || `${f.sourceId}_${f.channelId}`}
      fav={f}
      focused={activeKey === `fav:${f.id}`}
      onFocus={() => setFocusKey(`fav:${f.id}`)}
      onPlay={() => onPlayFavorite?.(f)}
      onWall={wallKeys.has(`${f.sourceId}_${f.channelId}`)}
    />
  ));

  // ── Collapsed: a thin "Live now" bar ──────────────────────────────
  if (mode === 'bar') {
    return (
      <div className="flex-shrink-0 flex items-center gap-3 h-11 px-3 border-t" style={{ background: LW.ground, borderColor: LW.line }} aria-label="Lineup (collapsed)">
        <span className="flex items-center gap-2 flex-shrink-0 text-[13px] font-semibold" style={{ color: LW.text }}>
          <span className="w-2 h-2 rounded-full" style={{ background: LW.live }} aria-hidden="true" />
          Live now · <span className="tabular-nums">{live.length}</span>
        </span>
        <div className="flex-1 min-w-0 flex gap-2 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
          {live.slice(0, 8).map((e) => {
            const p = searches[e.event_id];
            return (
              <button
                key={e.event_id}
                type="button"
                onClick={() => playEvent(e)}
                className="flex-shrink-0 inline-flex items-center gap-2 h-8 pl-1.5 pr-3 rounded-md text-[12px] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                style={{ background: LW.surface, color: LW.text, boxShadow: `inset 0 0 0 1px ${LW.line}` }}
                title={`Play ${e.away_team} vs ${e.home_team}`}
              >
                {hasTeams(e) ? <TeamMark name={e.away_team} art={teamArtOf(e, 'away')} size={20} /> : <EventMark event={e} size={20} />}
                <span className="font-medium whitespace-nowrap">{hasTeams(e) ? `${teamMonogram(e.away_team)} vs ${teamMonogram(e.home_team)}` : e.event_name}</span>
                <span className="tabular-nums whitespace-nowrap" style={{ color: LW.dim }}>
                  {p && !p.result ? `Finding… ${formatClock(now - p.startedAt)}` : p?.result ? (p.result.success ? 'On the wall' : 'No stream') : gameClockLine(e)}
                </span>
              </button>
            );
          })}
          {live.length === 0 && <span className="text-[12px] self-center" style={{ color: LW.faint }}>No live games right now</span>}
        </div>
        <ShelfButton onClick={() => onModeChange?.('rows')} title="Show lineup">
          Show lineup <IconChevron dir="up" />
        </ShelfButton>
      </div>
    );
  }

  const header = (
    <div className="flex items-center gap-1 flex-shrink-0">
      <ShelfButton onClick={() => onModeChange?.(mode === 'rows' ? 'row' : 'rows')} title={mode === 'rows' ? 'Show one row' : 'Show all rows'}>
        {mode === 'rows' ? <IconRows one /> : <IconRows />}
        <span className="hidden sm:inline">{mode === 'rows' ? 'One row' : 'All rows'}</span>
      </ShelfButton>
      <ShelfButton onClick={() => onModeChange?.('bar')} title="Hide lineup">
        <span className="hidden sm:inline">Hide lineup</span> <IconChevron dir="down" />
      </ShelfButton>
    </div>
  );

  // ── One tabbed row ────────────────────────────────────────────────
  if (mode === 'row') {
    const tabs = [
      { id: 'live', label: 'Live now', short: 'Live', count: live.length },
      { id: 'soon', label: 'Starting soon', short: 'Soon', count: soon.length },
      { id: 'fav', label: 'Favorites', short: 'Saved', count: favs.length }
    ];
    const cards = tab === 'live' ? liveCards : tab === 'soon' ? soonCards : favCards;
    return (
      <div className="flex-shrink-0 px-4 pt-2 pb-3 border-t" style={{ background: LW.ground, borderColor: LW.line }} aria-label="Lineup">
        <div className="flex items-center gap-1 mb-2">
          <div role="tablist" aria-label="Lineup rows" className="flex-1 sm:flex-none flex items-center gap-1 min-w-0 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className="relative flex-shrink-0 whitespace-nowrap h-8 px-2 sm:px-3 text-[13px] sm:text-[13.5px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-md"
                style={{ color: tab === t.id ? LW.text : LW.dim }}
              >
                {t.short ? <><span className="sm:hidden">{t.short}</span><span className="hidden sm:inline">{t.label}</span></> : t.label} <span className="tabular-nums font-normal" style={{ color: LW.faint }}>{t.count}</span>
                {tab === t.id && <span className="absolute left-2 right-2 sm:left-3 sm:right-3 -bottom-0.5 h-0.5 rounded" style={{ background: LW.live }} aria-hidden="true" />}
              </button>
            ))}
          </div>
          {tab !== 'fav' && <span className="hidden md:flex min-w-0 ml-2">{leagueChips}</span>}
          <span className="hidden sm:block flex-1" />
          {header}
        </div>
        <div role="list" className="flex gap-3 overflow-x-auto -mx-1 px-1 pt-1.5 pb-1.5" style={{ scrollbarWidth: 'none' }}>
          {cards}
          {cards.length === 0 && <span className="text-[12.5px] py-3" style={{ color: LW.faint }}>{tab === 'fav' ? 'No favorites yet' : 'Nothing here right now'}</span>}
        </div>
      </div>
    );
  }

  // ── All rows ──────────────────────────────────────────────────────
  return (
    <div
      className="flex-shrink-0 px-4 pt-2 pb-3 border-t space-y-3 overflow-y-auto"
      // Capped so the wall keeps most of the height: Live now and Starting
      // soon show in full, Your favorites scrolls into view below them.
      // "One row" and "Hide lineup" give the picture the rest.
      style={{ background: LW.ground, borderColor: LW.line, maxHeight: '46vh', scrollbarWidth: 'thin' }}
      aria-label="Lineup"
      onMouseLeave={() => setFocusKey(null)}
    >
      <Row title="Live now" count={live.length} onSeeAll={onOpenSlate} dimmed={activeRow !== 'live'} emptyText={activeLeague === 'all' ? 'No live games right now' : `No ${activeLeague} games live right now`} filters={leagueChips} extra={<span className="ml-2 flex-shrink-0">{header}</span>}>
        {liveCards}
      </Row>
      <Row title="Starting soon" count={soon.length} onSeeAll={onOpenSlate} dimmed={activeRow !== 'soon'} emptyText={`Nothing in the next ${STARTING_SOON_HOURS} hours`}>
        {soonCards}
      </Row>
      <Row title="Your favorites" count={favs.length} onSeeAll={onOpenFavorites} dimmed={activeRow !== 'fav'} emptyText="No favorites yet">
        {favCards}
      </Row>
    </div>
  );
};

export default React.memo(LineupShelf);
