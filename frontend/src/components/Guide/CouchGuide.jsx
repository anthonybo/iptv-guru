import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { showToast } from '../Toast';
import { getToken } from '../MultiView/slateData';
import { ensureFontsLoaded } from '../MultiView/slateFonts';
import { addToMultiview } from '../../utils/multiviewManager';
import useMediaQuery, { STACKED_QUERY } from '../../hooks/useMediaQuery';
import ChannelList, { laterTimes } from './ChannelList';
import './CouchGuide.css';

/**
 * TV guide, "Couch Focus": the program under the cursor fills the top of the
 * screen; below it, five channels by two and a half hours, driven by the
 * keyboard (or a remote that sends arrow keys).
 *
 *   ↑ ↓        channel            ← →       program / time
 *   Enter      watch              W         add to the Multi-View wall
 *   0–9        tune by number     PgUp/PgDn five channels
 *   C          next category      N         back to now
 *
 * Rows come from GET /api/guide/lineup: networks and local stations linked to
 * the user's feeds by the background EPG sync (workers/guideLinks.js). It loads
 * in chunks: channels and the next 4 hours first, then 6 more hours whenever the
 * view gets near the end of what is loaded; a channel's feeds only on Watch.
 */
const SPAN_MIN = 150;
const STEP_MIN = 30;
const VISIBLE_ROWS = 5;
const IDLE_SNAP_MS = 10 * 60 * 1000;
const SEARCH_HOURS = 24;
const REFRESH_MS = 5 * 60 * 1000;
const FIRST_HOURS = 4;
const CHUNK_HOURS = 6;
const CATEGORIES = ['All', 'Locals', 'Sports', 'News', 'Entertainment', 'Movies', 'Kids'];
const WASH = {
  Sports: '#16263a', News: '#1d2230', Movies: '#2a1b24', Entertainment: '#2a2318', Kids: '#16291f', Locals: '#1b2333'
};
const DISTANCE_KEY = 'guide_distance_v1';

const MIN = 60000;
const t = (d) => new Date(d).getTime();
const fmt = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtHour = (d) => {
  const x = new Date(d);
  return x.getMinutes() ? fmt(x) : x.toLocaleTimeString([], { hour: 'numeric' });
};
const floorTo = (ms, step) => Math.floor(ms / (step * MIN)) * step * MIN;

function timeLeft(p, now) {
  const m = Math.max(0, Math.round((t(p.stop) - now) / MIN));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m} min left`;
}
function startsIn(p, now) {
  const m = Math.round((t(p.start) - now) / MIN);
  if (m < 60) return `in ${m} min`;
  return `at ${fmt(p.start)}`;
}

/** Sports listings put the matchup in the sub-title ("Bruins at Hurricanes"). */
function isMatchup(p) {
  return !!p.subTitle && /\b(at|vs\.?|v)\b/i.test(p.subTitle)
    && (p.categories || []).some(c => /sport|hockey|football|basketball|baseball|soccer|tennis|golf/i.test(c));
}

export default function CouchGuide({ onChannelSelect }) {
  const stacked = useMediaQuery(STACKED_QUERY);   // touch screens and narrow windows: a list instead
  const [scrollTo, setScrollTo] = useState(null);
  const [data, setData] = useState(null);          // { channels, guideUpdatedAt }
  const [programs, setPrograms] = useState({});    // channel key → listings, merged across chunks
  const [loadedTo, setLoadedTo] = useState(0);
  const loadingMore = useRef(false);
  const [fetching, setFetching] = useState(false);   // a later chunk is on its way
  const [error, setError] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [category, setCategory] = useState('All');
  const [row, setRow] = useState(0);
  const [focusTime, setFocusTime] = useState(Date.now());   // the cursor is the program airing at this instant
  const [winStart, setWinStart] = useState(() => floorTo(Date.now() - 20 * MIN, STEP_MIN));
  const [tune, setTune] = useState('');
  const [distance, setDistance] = useState(() => {
    try { return localStorage.getItem(DISTANCE_KEY) || 'desk'; } catch { return 'desk'; }
  });
  const rootRef = useRef(null);
  // The list scrolls only when the keys move the cursor; a mouse click selects
  // in place so the row doesn't jump out from under the pointer.
  const [top, setTop] = useState(0);
  const followRow = useRef(true);
  // While the cursor sits on "now" the window moves with the clock; after
  // IDLE_SNAP_MS without input it returns to now.
  const followNow = useRef(true);
  const lastInput = useRef(Date.now());
  const tuneTimer = useRef(null);
  // The wheel scrolls the rows, never the page. React's onWheel is passive and
  // can't preventDefault, so this is a native listener; trackpads send many
  // small deltas, which are summed into one-row steps.
  const rowsRef = useRef(null);
  const wheelState = useRef({ first: 0, count: 0 });
  const wheelAcc = useRef(0);
  useEffect(() => {
    const el = rowsRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      wheelAcc.current += e.deltaY;
      if (Math.abs(wheelAcc.current) < 40) return;
      const step = wheelAcc.current > 0 ? 1 : -1;
      wheelAcc.current = 0;
      lastInput.current = Date.now();
      const { first: f, count } = wheelState.current;
      setTop(Math.max(0, Math.min(count - VISIBLE_ROWS, f + step)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [data]);

  useEffect(() => { ensureFontsLoaded(); }, []);

  const auth = () => ({ headers: { Authorization: `Bearer ${getToken()}` } });
  const load = useCallback(async () => {
    try {
      const resp = await fetch(`/api/guide/lineup?hours=${FIRST_HOURS}`, auth());
      const body = await resp.json();
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      setData({ channels: body.channels, guideUpdatedAt: body.guideUpdatedAt });
      setPrograms(body.programs || {});
      setLoadedTo(t(body.window.to));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  // Next chunk of listings, merged in (a program spanning two chunks comes twice).
  const loadMore = useCallback(async (from) => {
    if (loadingMore.current) return;
    loadingMore.current = true;
    setFetching(true);
    const to = from + CHUNK_HOURS * 3600e3;
    try {
      const resp = await fetch(`/api/guide/programs?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`, auth());
      const body = await resp.json();
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      setPrograms(prev => {
        const next = { ...prev };
        for (const [k, list] of Object.entries(body.programs || {})) {
          const seen = new Set((next[k] || []).map(p => t(p.start)));
          next[k] = [...(next[k] || []), ...list.filter(p => !seen.has(t(p.start)))];
        }
        return next;
      });
      setLoadedTo(to);
    } catch (err) {
      showToast(`Couldn't load later listings: ${err.message}`, 'error');
    } finally {
      loadingMore.current = false;
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    load();
    const r = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    const c = setInterval(() => setNow(Date.now()), 30000);
    return () => { clearInterval(r); clearInterval(c); };
  }, [load]);

  useEffect(() => { try { localStorage.setItem(DISTANCE_KEY, distance); } catch { /* private mode */ } }, [distance]);
  useEffect(() => { if (!stacked) rootRef.current?.focus({ preventScroll: true }); }, [data, stacked]);

  const allChannels = useMemo(
    () => (data?.channels || []).map(c => ({ ...c, programs: programs[c.key] || [] })),
    [data, programs]);
  const channels = useMemo(
    () => (category === 'All' ? allChannels : allChannels.filter(c => c.category === category)),
    [allChannels, category]);
  const counts = useMemo(() => {
    const m = { All: data?.channels?.length || 0 };
    (data?.channels || []).forEach(c => { m[c.category] = (m[c.category] || 0) + 1; });
    return m;
  }, [data]);

  const winEnd = winStart + SPAN_MIN * MIN;
  useEffect(() => {
    if (loadedTo && winEnd + 60 * MIN > loadedTo) loadMore(loadedTo);
  }, [winEnd, loadedTo, loadMore]);
  const safeRow = Math.min(row, Math.max(0, channels.length - 1));
  const channel = channels[safeRow];
  const programAt = (c, at) => c?.programs.find(p => t(p.start) <= at && t(p.stop) > at)
    || c?.programs.find(p => t(p.start) > at) || null;
  const focused = channel ? programAt(channel, Math.max(focusTime, winStart)) : null;
  const onAir = focused && t(focused.start) <= now && t(focused.stop) > now;

  // Feeds are fetched when needed: up to 12 per channel, one per account.
  const feedsFor = async (c) => {
    try {
      const resp = await fetch(`/api/guide/feeds?source=${encodeURIComponent(c.epgSourceId)}&channel=${encodeURIComponent(c.epgChannelId)}`, auth());
      const body = await resp.json();
      return resp.ok ? body.feeds || [] : [];
    } catch { return []; }
  };
  const watch = useCallback(async (c) => {
    const feeds = await feedsFor(c);
    const f = feeds[0];
    if (!f) { showToast(`No feed for ${c.name} in your accounts`, 'info'); return; }
    onChannelSelect?.({
      id: f.id, name: c.name, url: f.url, logo: c.logo || f.logo, sourceId: f.sourceId,
      sourceName: f.sourceName, sourceType: f.sourceType, tvgId: c.epgChannelId, guideKey: c.key, alternates: feeds
    });
  }, [onChannelSelect]);
  const addToWall = useCallback(async (c) => {
    const f = (await feedsFor(c))[0];
    if (!f) { showToast(`No feed for ${c.name} in your accounts`, 'info'); return; }
    const ok = await addToMultiview({ ...f, name: c.name, logo: c.logo || f.logo, searchQuery: c.name });
    if (ok) {
      window.dispatchEvent(new Event('multiviewUpdate'));
      showToast(`Added ${c.name} to Multi-View`);
    } else showToast(`Couldn't add ${c.name} to Multi-View`, 'error');
  }, []);

  const moveRow = useCallback((d) => setRow(r => Math.max(0, Math.min(channels.length - 1, r + d))), [channels.length]);
  const moveTime = useCallback((d) => {
    if (!channel) return;
    followNow.current = false;
    const cur = focused;
    if (d > 0) {
      const next = cur ? channel.programs.find(p => t(p.start) >= t(cur.stop)) : null;
      const at = next ? t(next.start) : (cur ? t(cur.stop) : focusTime + STEP_MIN * MIN);
      setFocusTime(at + 1);
      if (at >= winEnd - 20 * MIN) setWinStart(w => w + STEP_MIN * MIN);
    } else {
      const prev = cur ? [...channel.programs].reverse().find(p => t(p.stop) <= t(cur.start)) : null;
      const at = prev ? Math.max(t(prev.start), Date.now() - 60 * MIN) : focusTime - STEP_MIN * MIN;
      if (prev && t(prev.stop) <= Date.now() - 60 * MIN) return;
      setFocusTime(Math.max(at, floorTo(Date.now(), STEP_MIN) - 60 * MIN) + 1);
      if (at < winStart) setWinStart(w => Math.max(floorTo(Date.now(), STEP_MIN) - 60 * MIN, w - STEP_MIN * MIN));
    }
  }, [channel, focused, focusTime, winStart, winEnd]);
  const backToNow = useCallback(() => {
    followNow.current = true;
    setFocusTime(Date.now());
    setWinStart(floorTo(Date.now() - 20 * MIN, STEP_MIN));
  }, []);
  useEffect(() => {
    if (followNow.current || now - lastInput.current > IDLE_SNAP_MS) backToNow();
  }, [now, backToNow]);
  useEffect(() => { if (followRow.current) setTop(safeRow - 2); }, [safeRow]);
  const selectRow = (ri) => { followRow.current = false; lastInput.current = Date.now(); setRow(ri); };

  const tuneTo = useCallback((digits) => {
    const all = allChannels;
    const hit = all.find(c => String(c.number) === digits) || all.find(c => String(c.number).startsWith(digits));
    if (!hit) return;
    if (category !== 'All' && hit.category !== category) setCategory('All');
    const list = category === 'All' || hit.category === category ? channels : all;
    setRow(Math.max(0, (category !== 'All' && hit.category !== category ? all : list).indexOf(hit)));
  }, [allChannels, channels, category]);

  // Search: channels by name or number, shows by title or episode name. While
  // it is open the rest of the next SEARCH_HOURS load in the background, so
  // shows later today can be found.
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [hit, setHit] = useState(0);
  const searchRef = useRef(null);
  useEffect(() => {
    if (searchOpen && loadedTo && !fetching && loadedTo < Date.now() + SEARCH_HOURS * 3600e3) loadMore(loadedTo);
  }, [searchOpen, loadedTo, fetching, loadMore]);
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out = allChannels
      .filter(c => String(c.number) === q || c.name.toLowerCase().includes(q))
      .slice(0, 5).map(c => ({ kind: 'channel', channel: c }));
    const shows = [];
    for (const c of allChannels) {
      for (const p of c.programs) {
        if (t(p.stop) <= now) continue;
        if (p.title.toLowerCase().includes(q) || (p.subTitle || '').toLowerCase().includes(q)) shows.push({ kind: 'show', channel: c, program: p });
      }
    }
    shows.sort((a, b) => t(a.program.start) - t(b.program.start));
    return [...out, ...shows.slice(0, 12)];
  }, [query, allChannels, now]);
  // "/" opens search from anywhere on the page, even when focus is in the sidebar.
  useEffect(() => {
    const onDocKey = (e) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      setSearchOpen(true);
      searchRef.current?.focus();
    };
    document.addEventListener('keydown', onDocKey);
    return () => document.removeEventListener('keydown', onDocKey);
  }, []);
  const closeSearch = () => { setSearchOpen(false); setQuery(''); setHit(0); rootRef.current?.focus({ preventScroll: true }); };
  const pick = (r) => {
    if (!r) return;
    const later = r.kind === 'show' && t(r.program.start) > Date.now();
    if (stacked && !later) { closeSearch(); watch(r.channel); return; }
    setScrollTo(r.channel.key);
    followRow.current = true;
    lastInput.current = Date.now();
    setCategory('All');
    setRow(Math.max(0, allChannels.indexOf(r.channel)));
    if (later) {
      followNow.current = false;
      setFocusTime(t(r.program.start) + 1);
      setWinStart(floorTo(t(r.program.start) - 20 * MIN, STEP_MIN));
    } else backToNow();
    closeSearch();
  };
  const onSearchKey = (e) => {
    if (e.key === 'Escape') { closeSearch(); e.preventDefault(); }
    else if (e.key === 'ArrowDown') { setHit(h => Math.min(results.length - 1, h + 1)); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { setHit(h => Math.max(0, h - 1)); e.preventDefault(); }
    else if (e.key === 'Enter') { pick(results[hit]); e.preventDefault(); }
  };

  const onKeyDown = (e) => {
    if (e.target.closest && e.target.closest('input, textarea, select')) return;
    followRow.current = true;
    lastInput.current = Date.now();
    const k = e.key;
    if (/^[0-9]$/.test(k)) {
      const buf = (tune + k).slice(-3);
      setTune(buf);
      clearTimeout(tuneTimer.current);
      tuneTimer.current = setTimeout(() => { tuneTo(buf); setTune(''); }, 1100);
      e.preventDefault();
      return;
    }
    switch (k) {
      case 'ArrowDown': moveRow(1); break;
      case 'ArrowUp': moveRow(-1); break;
      case 'PageDown': moveRow(VISIBLE_ROWS); break;
      case 'PageUp': moveRow(-VISIBLE_ROWS); break;
      case 'ArrowRight': moveTime(1); break;
      case 'ArrowLeft': moveTime(-1); break;
      case 'Enter': if (channel) watch(channel); break;
      case 'w': case 'W': if (channel) addToWall(channel); break;
      case 'n': case 'N': backToNow(); break;
      case 'c': case 'C': {
        const i = CATEGORIES.indexOf(category);
        setCategory(CATEGORIES[(i + 1) % CATEGORIES.length]); setRow(0); setTop(0);
        break;
      }
      default: return;
    }
    e.preventDefault();
  };

  const tuneMatch = tune && (data?.channels || []).find(c => String(c.number).startsWith(tune));
  const first = Math.max(0, Math.min(channels.length - VISIBLE_ROWS, top));
  const visible = channels.slice(first, first + VISIBLE_ROWS);
  // Listings past loadedTo haven't arrived yet; they shimmer until the chunk lands.
  const pendingFrom = loadedTo ? Math.max(loadedTo, winStart) : winEnd;
  wheelState.current = { first, count: channels.length };
  const pct = (ms) => Math.max(0, Math.min(100, ((ms - winStart) / (SPAN_MIN * MIN)) * 100));
  const ticks = [0, 30, 60, 90, 120].map(m => winStart + m * MIN);
  const updated = data?.guideUpdatedAt ? Math.round((now - t(data.guideUpdatedAt)) / MIN) : null;

  let body;
  if (error && !data) {
    body = (
      <div className="cg-empty">
        <h2>The guide didn't load</h2>
        <p>{error}</p>
        <button type="button" onClick={load}>Try again</button>
      </div>
    );
  } else if (!data) {
    body = <div className="cg-empty"><div className="cg-skel" /><div className="cg-skel short" /></div>;
  } else if (!data.channels.length) {
    body = (
      <div className="cg-empty">
        <h2>Your guide is still being built</h2>
        <p>The background guide sync links TV networks and your local stations to the channels in your accounts.
          It runs every 30 minutes; the Guide status at the bottom of the sidebar shows when it's working.</p>
      </div>
    );
  } else if (stacked) {
    const at = focusTime > now + MIN ? focusTime : now;
    const goTo = (ms) => { lastInput.current = Date.now(); followNow.current = false; setFocusTime(ms + 1); setWinStart(ms); };
    body = (
      <>
        <div className="cg-bar2">
          <div className="cg-cats" role="tablist" aria-label="Category">
            {CATEGORIES.filter(c => counts[c]).map(c => (
              <button key={c} type="button" role="tab" aria-selected={c === category} className={c === category ? 'on' : ''}
                onClick={() => { setCategory(c); setScrollTo(null); }}>{c} <span className="num">{counts[c]}</span></button>
            ))}
          </div>
          <div className="cg-times" role="group" aria-label="Time">
            <button type="button" aria-pressed={at === now} className={at === now ? 'on' : ''} onClick={backToNow}>On now</button>
            {laterTimes(now).map(ms => (
              <button key={ms} type="button" className={`num ${at === ms + 1 ? 'on' : ''}`} aria-pressed={at === ms + 1} onClick={() => goTo(ms)}>{fmt(ms)}</button>
            ))}
          </div>
          <div className={`cg-loadbar ${fetching ? 'on' : ''}`} role="progressbar" aria-label="Loading later listings" aria-hidden={!fetching} />
        </div>
        <ChannelList channels={channels} listOf={c => c.programs} now={now} at={at} scrollTo={scrollTo} onPick={watch} />
      </>
    );
  } else {
    const game = focused?.game || null;
    const matchup = focused && (game || isMatchup(focused));
    const headline = focused ? (matchup ? focused.subTitle : focused.title) : channel?.name;
    const subline = focused ? (matchup ? focused.title : [focused.episode, focused.subTitle].filter(Boolean).join(' · ')) : '';
    const tags = (focused?.categories || []).filter(c => !/^(series|movie|sports( event)?|news)$/i.test(c)).slice(0, 2);
    body = (
      <>
        <div className="cg-backdrop" style={{ background: `radial-gradient(60% 80% at 75% 35%, ${WASH[channel?.category] || WASH.Entertainment}, transparent 75%), ${(WASH[channel?.category] || WASH.Entertainment)}55` }}>
          {game && (game.away.logo || game.home.logo) ? (
            <div className="cg-marks">
              {game.away.logo && <img src={game.away.logo} alt="" />}
              {game.home.logo && <img src={game.home.logo} alt="" />}
            </div>
          ) : focused?.icon
            ? <div className="cg-poster" style={{ backgroundImage: `url("${focused.icon}")` }} />
            : <div className="cg-ghost">{headline}</div>}
        </div>

        <section className="cg-hero" aria-live="polite">
          <div className="cg-chrow">
            {channel?.logo && <img className={`cg-logo ${channel.logoDarkInk ? 'ink' : ''}`} src={channel.logo} alt="" />}
            <span className="num">{channel?.number} · {channel?.name}</span>
            <span className="cg-tag">{channel?.category}</span>
          </div>
          <h1>{headline}</h1>
          {subline && <div className="cg-sub">{subline}</div>}
          {game && (game.live || game.final) && (
            <div className="cg-score">
              <span className="num">{game.away.abbr || game.away.name} {game.away.score} – {game.home.score} {game.home.abbr || game.home.name}</span>
              <span className="clk">{game.final ? 'Final' : game.clock}</span>
            </div>
          )}
          {focused && (
            <div className="cg-meta">
              {onAir && (focused.isLive || game?.live) && <span className="cg-live">LIVE</span>}
              {focused.isNew && <span className="cg-tag strong">NEW</span>}
              {focused.isPremiere && <span className="cg-tag strong">PREMIERE</span>}
              <span className="num">{fmt(focused.start)}–{fmt(focused.stop)}</span>
              {onAir ? (
                <>
                  <span className={`cg-bar ${focused.isLive ? 'live' : ''}`}><i style={{ width: `${Math.min(100, ((now - t(focused.start)) / (t(focused.stop) - t(focused.start))) * 100)}%` }} /></span>
                  <span className="num">{timeLeft(focused, now)}</span>
                </>
              ) : <span>{t(focused.start) > now ? `Starts ${startsIn(focused, now)}` : 'Ended'}</span>}
              {tags.length > 0 && <span className="cg-faint">{tags.join(' · ')}</span>}
            </div>
          )}
          {focused?.description && <p>{focused.description}</p>}
          {!focused && <p className="cg-faint">No listings for this channel right now.</p>}
          <div className="cg-hint">
            <button type="button" onClick={() => channel && watch(channel)}><kbd>Enter</kbd>Watch</button>
            <button type="button" onClick={() => channel && addToWall(channel)}><kbd>W</kbd>Add to wall</button>
            <span><kbd>0–9</kbd>Tune</span>
            <span><kbd>C</kbd>Category</span>
            <span className="cg-faint">{channel?.feedCount} feed{channel?.feedCount === 1 ? '' : 's'} in your accounts</span>
          </div>
        </section>

        <section className="cg-guide">
          <div className="cg-cats" role="tablist" aria-label="Category">
            {CATEGORIES.filter(c => counts[c]).map(c => (
              <button key={c} type="button" role="tab" aria-selected={c === category}
                className={c === category ? 'on' : ''} onClick={() => { setCategory(c); setRow(0); setTop(0); rootRef.current?.focus({ preventScroll: true }); }}>
                {c} <span className="num">{counts[c]}</span>
              </button>
            ))}
          </div>
          <div className={`cg-loadbar ${fetching ? 'on' : ''}`} role="progressbar" aria-label="Loading later listings" aria-hidden={!fetching} />
          <div className="cg-head">
            <span>
              {new Date(winStart).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
              {fetching && <span className="cg-faint cg-loading"> · loading later shows</span>}
            </span>
            <div className="cg-ticks">
              {ticks.map(tk => <span key={tk} style={{ left: `${pct(tk)}%` }}>{fmtHour(tk)}</span>)}
              {now >= winStart && now < winEnd && (
                <div className="cg-now" style={{ left: `${pct(now)}%` }}><span>{fmt(now)}</span></div>
              )}
            </div>
          </div>
          <div className="cg-rows" ref={rowsRef}>
            {visible.map((c, i) => {
              const ri = first + i;
              const list = c.programs.filter(p => t(p.stop) > winStart && t(p.start) < winEnd);
              return (
                <div key={c.key} className={`cg-row ${ri === safeRow ? 'on' : ''}`}>
                  <button type="button" className="cg-ch" onClick={() => selectRow(ri)} onDoubleClick={() => watch(c)} title={c.name}>
                    <span className="n num">{c.number}</span>
                    {c.logo ? <img className={`cg-logo ${c.logoDarkInk ? 'ink' : ''}`} src={c.logo} alt={c.name} />
                      : <span className="cg-chname">{c.name}</span>}
                  </button>
                  <div className="cg-lane">
                    {pendingFrom < winEnd && (
                      <div className="cg-cell pending" aria-hidden="true"
                        style={{ left: `calc(${pct(pendingFrom)}% + 3px)`, width: `calc(${100 - pct(pendingFrom)}% - 6px)` }} />
                    )}
                    {list.length === 0 && pendingFrom >= winEnd && <div className="cg-cell none" style={{ left: 0, width: '100%' }}><b>No listings</b></div>}
                    {list.map(p => {
                      const l = pct(t(p.start)), r = pct(t(p.stop));
                      const isFocus = ri === safeRow && focused && t(p.start) === t(focused.start);
                      const past = t(p.stop) <= now;
                      return (
                        <button type="button" key={`${c.key}|${p.start}`}
                          className={`cg-cell ${isFocus ? 'f' : ''} ${past ? 'past' : ''}`}
                          style={{ left: `calc(${l}% + 3px)`, width: `calc(${r - l}% - 6px)` }}
                          onClick={() => {
                            selectRow(ri);
                            followNow.current = t(p.start) <= now && t(p.stop) > now;
                            setFocusTime(followNow.current ? now : Math.max(t(p.start), winStart) + 1);
                          }}
                          onDoubleClick={() => watch(c)}>
                          <b>{(p.isLive || p.game?.live) && t(p.start) <= now && t(p.stop) > now && <span className="cg-live">LIVE</span>}{p.title}</b>
                          {p.game && (p.game.live || p.game.final) && (
                            <span className="cg-cellscore num">
                              {p.game.away.logo && <img src={p.game.away.logo} alt="" />}{p.game.away.score}–{p.game.home.score}
                              {p.game.home.logo && <img src={p.game.home.logo} alt="" />}
                              {p.game.live && p.game.clock && <em>{p.game.clock}</em>}
                            </span>
                          )}
                          <span className="num">{t(p.start) < winStart ? '← ' : ''}{fmt(p.start)}–{fmt(p.stop)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {channels.length > VISIBLE_ROWS && (
              <div className="cg-rail" aria-hidden="true">
                <i style={{ top: `${(first / channels.length) * 100}%`, height: `${(VISIBLE_ROWS / channels.length) * 100}%` }} />
              </div>
            )}
          </div>
          <div className="cg-pos num">{safeRow + 1} of {channels.length}</div>
        </section>
        {tune && (
          <div className="cg-tune" role="status">
            {tune.padEnd(3, '–')}
            <small>{tuneMatch ? tuneMatch.name : 'No channel'}</small>
          </div>
        )}
      </>
    );
  }

  return (
    <div ref={rootRef} className={`cg-root ${stacked ? 'stacked' : distance}`} tabIndex={stacked ? undefined : 0} onKeyDown={stacked ? undefined : onKeyDown}
      aria-label={stacked ? 'TV guide' : 'TV guide. Arrow keys move, Enter watches, W adds to the wall.'}>
      <div className="cg-search" role="search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
        <input ref={searchRef} type="search" value={query} placeholder="Search channels and shows"
          aria-label="Search channels and shows" aria-controls="cg-results" aria-expanded={searchOpen && !!query}
          onFocus={() => setSearchOpen(true)} onChange={(e) => { setQuery(e.target.value); setHit(0); }}
          onKeyDown={onSearchKey} onBlur={() => setTimeout(() => setSearchOpen(false), 150)} />
        {!query && <kbd>/</kbd>}
        {searchOpen && query.trim() && (
          <ul id="cg-results" className="cg-results" role="listbox">
            {results.length === 0 && (
              <li className="cg-noresult">{fetching ? 'Searching later listings…' : `Nothing on in the next ${SEARCH_HOURS} hours matches “${query.trim()}”`}</li>
            )}
            {results.map((r, i) => {
              const live = r.kind === 'show' && t(r.program.start) <= now;
              return (
                <li key={r.kind === 'show' ? `${r.channel.key}|${r.program.start}` : r.channel.key} role="option" aria-selected={i === hit}
                  className={i === hit ? 'on' : ''} onMouseEnter={() => setHit(i)} onMouseDown={(e) => { e.preventDefault(); pick(r); }}>
                  {r.channel.logo ? <img className={`cg-logo ${r.channel.logoDarkInk ? 'ink' : ''}`} src={r.channel.logo} alt="" />
                    : <span className="cg-rlogo" />}
                  <span className="cg-rtext">
                    <b>{r.kind === 'show' ? r.program.title : r.channel.name}</b>
                    <span>
                      {r.kind === 'show'
                        ? <>{live ? <em>On now</em> : <span className="num">{t(r.program.start) - now > 20 * 3600e3 ? new Date(r.program.start).toLocaleDateString([], { weekday: 'short' }) + ' ' : ''}{fmt(r.program.start)}</span>} · {r.channel.number} {r.channel.name}{r.program.subTitle ? ` · ${r.program.subTitle}` : ''}</>
                        : <><span className="num">{r.channel.number}</span> · {r.channel.category}</>}
                    </span>
                  </span>
                </li>
              );
            })}
            {results.length > 0 && fetching && <li className="cg-noresult">Searching later listings…</li>}
          </ul>
        )}
      </div>
      <div className="cg-corner">
        {updated !== null && (
          <span className="cg-pill" title="When the background sync last loaded new listings">
            <i aria-hidden="true" /> Guide updated {updated < 1 ? 'just now' : updated < 60 ? `${updated} min ago` : `${Math.floor(updated / 60)}h ago`}
          </span>
        )}
        <div className="cg-dist" role="group" aria-label="Viewing distance">
          <button type="button" className={distance === 'desk' ? 'on' : ''} onClick={() => setDistance('desk')}>Desk</button>
          <button type="button" className={distance === 'room' ? 'on' : ''} onClick={() => setDistance('room')}>Room</button>
        </div>
        <span className="cg-clock num">{fmt(now)}</span>
      </div>
      {body}
    </div>
  );
}
