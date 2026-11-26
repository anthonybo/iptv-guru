/**
 * Watch page: one channel playing, with a five-row guide strip under the
 * picture so flipping never leaves the page.
 *
 * What is WATCHING (the playing channel, live dot in the strip) and what is
 * being LOOKED AT (the highlighted row, red ring) are kept apart: ↑/↓ previews
 * another channel in the info column while the picture keeps playing, and
 * Enter tunes to it. PgUp/PgDn flip straight away.
 *
 * Feeds: a channel from the guide carries up to 12 feeds, one per account
 * (`alternates`). When one dies the next is tried, and the feed box says which
 * feed is playing and why the earlier ones were skipped. Feeds can be read with
 * the quality probe; an account a Multi-View tile is streaming from is never
 * read without a warning, because many accounts allow one connection.
 *
 * The EPG matcher lives in the IPTV Editor now ("Fix guide data").
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import IPTVPlayer from '../../IPTVPlayer';
import { showToast } from '../Toast';
import { getToken } from '../MultiView/slateData';
import { ensureFontsLoaded } from '../MultiView/slateFonts';
import { addToMultiview, getMultiviewStreams } from '../../utils/multiviewManager';
import { addAuthToStreamUrl } from '../../utils/streamAuth';
import { streamBase } from '../../utils/streamBase';
import './WatchPage.css';

const MIN = 60 * 1000;
const SPAN_MIN = 150;
const STEP_MIN = 30;
const ROWS = 5;
const MAX_REMOUNT_CYCLES = 2;
const PROBE_CONCURRENCY = 2;
const REFRESH_MS = 5 * MIN;
const PLAYBACK_KEY = 'watch.playback';
const VOLUME_KEY = 'watch.volume';

const PLAYBACK = [
  { id: 'mpegts-player', label: 'TS', hint: 'Default. Plays the raw stream' },
  { id: 'hls-player', label: 'HLS', hint: 'For feeds that only offer HLS' },
  { id: 'hls-stream', label: 'HLS remux', hint: 'Remuxed by the server; steadier on bad feeds' },
  { id: 'test-video', label: 'Test video', hint: 'Checks the player itself' }
];

// Why the player gave up on a feed, in words.
const REASONS = {
  no_play_timeout: 'never started',
  stale: 'stopped sending video',
  timeout_exhausted: 'kept dropping',
  buffer_drained: 'ran out of video'
};

const t = (d) => new Date(d).getTime();
const fmt = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtTick = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
const floorTo = (ms, step) => Math.floor(ms / (step * MIN)) * step * MIN;
const hostOf = (s) => String(s || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
const feedKey = (f) => `${f?.sourceId}|${f?.id}`;
const norm = (s) => String(s || '').toLowerCase()
  .replace(/\b(hd|fhd|uhd|4k|sd|us|usa|channel|network|tv)\b/g, '')
  .replace(/[^a-z0-9]/g, '');
const auth = () => ({ headers: { Authorization: `Bearer ${getToken()}` } });
const programAt = (list, at) => list.find(p => t(p.start) <= at && t(p.stop) > at) || null;
const nextAfter = (list, p, at) => (p ? list.find(x => t(x.start) >= t(p.stop)) : list.find(x => t(x.start) > at)) || null;

/** The guide channel this stream belongs to: an exact key from the guide, else its tvg-id, else its name. */
function findGuideChannel(channels, sel) {
  if (!sel || !channels.length) return null;
  if (sel.guideKey) {
    const hit = channels.find(c => c.key === sel.guideKey);
    if (hit) return hit;
  }
  const tvg = String(sel.tvgId || '').toLowerCase();
  if (tvg) {
    const hit = channels.find(c => c.epgChannelId.toLowerCase() === tvg);
    if (hit) return hit;
  }
  const n = norm(sel.name);
  return n ? channels.find(c => norm(c.name) === n) || null : null;
}

function readingOf(q) {
  if (!q || q.status === 'testing') return null;
  if (q.status !== 'passed') return null;
  const kbps = q.videoKbps;
  return [
    q.resolution && q.resolution !== 'unknown' ? q.resolution : (q.height ? `${q.height}p` : null),
    q.fps ? `${q.fps % 1 === 0 ? q.fps : q.fps.toFixed(2)} fps` : null,
    kbps ? (kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${kbps} kbps`) : null,
    q.speed != null ? `${q.speed.toFixed(1)}× speed` : null
  ].filter(Boolean).join(' · ');
}

const Icon = ({ d, className = 'wp-i' }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">{d}</svg>
);
const I = {
  back: <path d="M19 12H5m6-6-6 6 6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  ext: <><path d="M14 4h6v6" /><path d="M20 4 10 14" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>,
  sliders: <><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>,
  down: <path d="m6 9 6 6 6-6" />,
  check: <path d="m5 12 5 5 9-10" />,
  pause: <><path d="M8 5v14" /><path d="M16 5v14" /></>,
  pip: <><rect x="3" y="5" width="18" height="14" rx="2" /><rect x="12" y="11" width="7" height="6" rx="1" /></>,
  play: <path d="M7 5v14l12-7z" />,
  vol: <><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16.5 8.5a5 5 0 0 1 0 7" /></>,
  mute: <><path d="M4 9v6h4l5 4V5L8 9z" /><path d="m17 9 4 6M21 9l-4 6" /></>,
  full: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  guide: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18" /></>,
  warn: <><path d="M12 4 2.5 20h19z" /><path d="M12 10v4M12 17h.01" /></>,
  x: <path d="M6 6l12 12M18 6 6 18" />
};

export default function WatchPage({
  sessionId,
  selectedChannel,
  matchedChannels = {},
  backLabel = 'Back',
  onBack,
  onTune,
  onFixGuide,
  active = true,
  onPipChange,
  onShow
}) {
  const [lineup, setLineup] = useState(null);          // { channels, programs, guideUpdatedAt }
  const [lineupError, setLineupError] = useState(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => { ensureFontsLoaded(); }, []);
  const loadLineup = useCallback(async () => {
    try {
      const resp = await fetch('/api/guide/lineup?hours=3', auth());
      const body = await resp.json();
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      setLineup({ channels: body.channels || [], programs: body.programs || {}, guideUpdatedAt: body.guideUpdatedAt });
      setLineupError(null);
    } catch (err) {
      setLineupError(err.message);
    }
  }, []);
  useEffect(() => {
    loadLineup();
    const r = setInterval(() => { if (!document.hidden) loadLineup(); }, REFRESH_MS);
    const c = setInterval(() => setNow(Date.now()), 30000);
    return () => { clearInterval(r); clearInterval(c); };
  }, [loadLineup]);

  const channels = useMemo(() => lineup?.channels || [], [lineup]);
  const listOf = useCallback((c) => (c && lineup?.programs[c.key]) || [], [lineup]);
  const guideCh = useMemo(() => findGuideChannel(channels, selectedChannel), [channels, selectedChannel]);
  const playingIdx = guideCh ? channels.indexOf(guideCh) : -1;

  // ---------- feeds ----------
  const [feeds, setFeeds] = useState([]);
  const [feedIdx, setFeedIdx] = useState(0);
  const [failed, setFailed] = useState({});      // feed key → reason
  const [probes, setProbes] = useState({});      // feed key → probe result
  const [busy, setBusy] = useState(new Set());   // account ids a Multi-View tile streams from
  const identity = selectedChannel ? `${selectedChannel.sourceId}|${selectedChannel.id}|${selectedChannel.name}` : '';

  useEffect(() => {
    if (!selectedChannel) { setFeeds([]); return undefined; }
    setFeedIdx(0); setFailed({}); setProbes({});
    const own = { id: selectedChannel.id, url: selectedChannel.url, sourceId: selectedChannel.sourceId,
      sourceName: selectedChannel.sourceName, sourceType: selectedChannel.sourceType, name: selectedChannel.name, logo: selectedChannel.logo };
    if (selectedChannel.alternates?.length) { setFeeds(selectedChannel.alternates); return undefined; }
    setFeeds([own]);
    if (!guideCh) return undefined;
    // Not from the guide: the guide's feeds for this channel become the fallbacks, this one first.
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(`/api/guide/feeds?source=${encodeURIComponent(guideCh.epgSourceId)}&channel=${encodeURIComponent(guideCh.epgChannelId)}`, auth());
        const body = await resp.json();
        if (cancelled || !resp.ok) return;
        const rest = (body.feeds || []).filter(f => feedKey(f) !== feedKey(own));
        setFeeds([own, ...rest]);
      } catch { /* the one feed we have still plays */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, guideCh?.key]);

  const feed = feeds[feedIdx] || null;
  const playChannel = useMemo(() => {
    if (!selectedChannel) return null;
    if (!feed || feedKey(feed) === `${selectedChannel.sourceId}|${selectedChannel.id}`) return selectedChannel;
    return { ...selectedChannel, id: feed.id, url: feed.url, sourceId: feed.sourceId, sourceName: feed.sourceName,
      sourceType: feed.sourceType, logo: selectedChannel.logo || feed.logo };
  }, [selectedChannel, feed]);

  // ---------- player ----------
  const [playback, setPlayback] = useState(() => {
    try { return localStorage.getItem(PLAYBACK_KEY) || 'mpegts-player'; } catch { return 'mpegts-player'; }
  });
  useEffect(() => { try { localStorage.setItem(PLAYBACK_KEY, playback); } catch { /* private mode */ } }, [playback]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [gaveUp, setGaveUp] = useState(null);
  const [quality, setQuality] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(() => {
    try { const v = parseFloat(localStorage.getItem(VOLUME_KEY)); return Number.isFinite(v) ? v : 1; } catch { return 1; }
  });
  useEffect(() => { try { localStorage.setItem(VOLUME_KEY, String(volume)); } catch { /* private mode */ } }, [volume]);
  const changeVolume = (v) => { setVolume(v); if (v > 0 && muted) setMuted(false); };
  const videoRef = useRef(null);
  const stageRef = useRef(null);
  const cumulativeFailuresRef = useRef(0);
  const recoveryCycleRef = useRef(0);

  useEffect(() => {
    cumulativeFailuresRef.current = 0; recoveryCycleRef.current = 0;
    setGaveUp(null); setQuality(null); setPlaying(false); setPaused(false);
  }, [identity]);

  const handleStreamDead = (reason) => {
    if (gaveUp) return;
    const key = feedKey(feed);
    setFailed(prev => ({ ...prev, [key]: REASONS[reason] || 'didn\'t play' }));
    const next = feeds.findIndex((f, i) => i > feedIdx && !failed[feedKey(f)]);
    if (next !== -1) {
      showToast(`Feed ${feedIdx + 1} ${REASONS[reason] || "didn't play"} — trying feed ${next + 1} of ${feeds.length}`, 'info');
      cumulativeFailuresRef.current = 0; recoveryCycleRef.current = 0;
      setFeedIdx(next); setPlaying(false); setQuality(null);
      setRefreshKey(k => k + 1);
      return;
    }
    recoveryCycleRef.current += 1;
    if (recoveryCycleRef.current >= MAX_REMOUNT_CYCLES) {
      setGaveUp({ reason: REASONS[reason] || reason || 'unknown', tried: feeds.length });
      return;
    }
    setRefreshKey(k => k + 1);
  };
  const playFeed = (i) => {
    cumulativeFailuresRef.current = 0; recoveryCycleRef.current = 0;
    setGaveUp(null); setPlaying(false); setQuality(null);
    setFailed(prev => { const n = { ...prev }; delete n[feedKey(feeds[i])]; return n; });
    setFeedIdx(i); setRefreshKey(k => k + 1);
  };
  const retry = () => {
    setFailed({});
    playFeed(0);
  };

  const onVideoElement = useCallback((el) => {
    videoRef.current = el;
    if (!el) return;
    el.muted = muted;
    el.addEventListener('pause', () => setPaused(true));
    el.addEventListener('play', () => setPaused(false));
    el.addEventListener('enterpictureinpicture', () => { setPip(true); pipCallbacks.current.onPipChange?.(true); });
    el.addEventListener('leavepictureinpicture', () => {
      setPip(false);
      if (!activeRef.current && !el.paused) pipCallbacks.current.onShow?.();
      pipCallbacks.current.onPipChange?.(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const togglePause = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  };
  const toggleMute = () => setMuted(m => !m);
  // Picture-in-picture: the browser's floating window, which stays on top of
  // other tabs and sites. Leaving it with "back to tab" (video still playing)
  // returns to this page; closing it (the browser pauses the video) stops.
  const [pip, setPip] = useState(false);
  const pipSupported = typeof document !== 'undefined' && document.pictureInPictureEnabled;
  const activeRef = useRef(active);
  activeRef.current = active;
  const pipCallbacks = useRef({});
  pipCallbacks.current = { onPipChange, onShow };
  const togglePip = async () => {
    const v = videoRef.current;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (v) await v.requestPictureInPicture();
    } catch (err) {
      showToast(`Picture-in-picture isn't available: ${err.message}`, 'error');
    }
  };
  useEffect(() => {
    if (active && document.pictureInPictureElement && document.pictureInPictureElement === videoRef.current) {
      document.exitPictureInPicture().catch(() => {});
    }
  }, [active]);
  // Leaving the page entirely ends picture-in-picture with it.
  useEffect(() => () => { pipCallbacks.current.onPipChange?.(false); }, []);
  const fullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen?.();
  };

  // ---------- strip ----------
  const [hi, setHi] = useState(null);            // highlighted row index; null = the playing row
  const [guideHidden, setGuideHidden] = useState(false);
  // Scrolling and previewing are separate: the wheel moves the strip (top),
  // only ↑/↓ or a click moves the preview (hi). The wheel used to move the
  // preview, so scrolling put "Previewing … Enter to tune" over the video.
  const [top, setTop] = useState(null);          // first row shown; null = follow the highlight
  useEffect(() => { setHi(null); setTop(null); }, [identity]);
  const cursor = hi ?? (playingIdx >= 0 ? playingIdx : 0);
  const previewing = hi !== null && hi !== playingIdx;
  const hiCh = channels[cursor] || null;
  const maxFirst = Math.max(0, channels.length - ROWS);
  const first = top === null
    ? Math.max(0, Math.min(maxFirst, cursor - 2))
    : Math.max(0, Math.min(maxFirst, top));
  const firstRef = useRef(first);
  firstRef.current = first;
  const rows = channels.slice(first, first + ROWS);
  const winStart = floorTo(now - 30 * MIN, STEP_MIN);
  const winEnd = winStart + SPAN_MIN * MIN;
  const pct = (ms) => Math.max(0, Math.min(100, ((ms - winStart) / (SPAN_MIN * MIN)) * 100));
  const ticks = [0, 30, 60, 90, 120].map(m => winStart + m * MIN);

  const move = useCallback((d) => {
    if (!channels.length) return;
    setTop(null); // the keyboard brings the strip back to the highlight
    setHi(h => {
      const from = h ?? (playingIdx >= 0 ? playingIdx : 0);
      const to = Math.max(0, Math.min(channels.length - 1, from + d));
      return to === playingIdx ? null : to;
    });
  }, [channels.length, playingIdx]);

  const [tuning, setTuning] = useState(null);
  const tune = useCallback(async (c) => {
    if (!c) return;
    if (c === guideCh) { setHi(null); return; }
    setTuning(c);
    try {
      const resp = await fetch(`/api/guide/feeds?source=${encodeURIComponent(c.epgSourceId)}&channel=${encodeURIComponent(c.epgChannelId)}`, auth());
      const body = await resp.json();
      const list = resp.ok ? body.feeds || [] : [];
      const f = list[0];
      if (!f) { showToast(`No feed for ${c.name} in your accounts`, 'info'); return; }
      onTune?.({
        id: f.id, name: c.name, url: f.url, logo: c.logo || f.logo, sourceId: f.sourceId,
        sourceName: f.sourceName, sourceType: f.sourceType, tvgId: c.epgChannelId, guideKey: c.key, alternates: list
      });
    } catch (err) {
      showToast(`Couldn't tune to ${c.name}: ${err.message}`, 'error');
    } finally {
      setTuning(null);
    }
  }, [guideCh, onTune]);
  const flip = (d) => {
    if (playingIdx < 0) return;
    tune(channels[Math.max(0, Math.min(channels.length - 1, playingIdx + d))]);
  };

  // The wheel scrolls the strip, never the page and never the preview.
  const stripRef = useRef(null);
  const wheelAcc = useRef(0);
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      wheelAcc.current += e.deltaY;
      if (Math.abs(wheelAcc.current) < 40) return;
      const d = wheelAcc.current > 0 ? 1 : -1;
      wheelAcc.current = 0;
      setTop(Math.max(0, Math.min(maxFirst, firstRef.current + d)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [maxFirst, lineup, guideHidden]);

  // ---------- actions ----------
  const [feedsOpen, setFeedsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmKey, setConfirmKey] = useState(null);   // feed waiting for "switch anyway"
  const [testingAll, setTestingAll] = useState(false);
  const testAllRef = useRef(false);

  useEffect(() => {
    if (!feedsOpen) return;
    getMultiviewStreams().then(list => {
      setBusy(new Set((list || []).map(s => String(s.sourceId ?? s.source_id ?? '')).filter(Boolean)));
    }).catch(() => {});
  }, [feedsOpen]);
  const sharesAccount = (f) => f && feedKey(f) !== feedKey(feed) && busy.has(String(f.sourceId));

  const testOne = useCallback(async (f) => {
    const key = feedKey(f);
    setProbes(p => ({ ...p, [key]: { status: 'testing' } }));
    try {
      const resp = await fetch('/api/live-events/channel-candidates/quality', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ sourceId: f.sourceId, channelId: f.id })
      });
      const data = await resp.json();
      setProbes(p => ({ ...p, [key]: resp.ok && data.success !== false ? data : { status: 'failed', error: data.error || `HTTP ${resp.status}` } }));
    } catch (err) {
      setProbes(p => ({ ...p, [key]: { status: 'failed', error: err.message } }));
    }
  }, []);
  const testAll = async () => {
    if (testingAll) { testAllRef.current = false; return; }
    const queue = feeds.filter(f => feedKey(f) !== feedKey(feed) && !sharesAccount(f) && !probes[feedKey(f)]);
    if (!queue.length) return;
    testAllRef.current = true; setTestingAll(true);
    let n = 0;
    const worker = async () => { while (testAllRef.current && n < queue.length) await testOne(queue[n++]); };
    await Promise.all(Array.from({ length: PROBE_CONCURRENCY }, worker));
    testAllRef.current = false; setTestingAll(false);
  };

  const addToWall = async () => {
    if (!playChannel) return;
    const ok = await addToMultiview({ ...playChannel, searchQuery: guideCh?.name || playChannel.name });
    if (ok) {
      window.dispatchEvent(new Event('multiviewUpdate'));
      showToast(`Added ${playChannel.name} to Multi-View`, 'success');
    } else showToast(`Couldn't add ${playChannel.name} to Multi-View`, 'error');
  };
  const openInVlc = async () => {
    if (!playChannel || !sessionId) return;
    let url = `${streamBase()}/api/stream/${sessionId}/${encodeURIComponent(playChannel.id || playChannel.tvgId)}?format=ts`;
    if (playChannel.sourceId) url += `&source_id=${playChannel.sourceId}`;
    url = addAuthToStreamUrl(url);
    try {
      await navigator.clipboard.writeText(url);
      showToast('Stream link copied. In VLC: File → Open Network, then paste', 'success');
    } catch {
      window.prompt('Copy this link into VLC (File → Open Network):', url);
    }
  };
  const fixGuide = () => onFixGuide?.(playChannel || selectedChannel);

  // ---------- keys ----------
  const keyState = useRef({});
  keyState.current = { active, move, tune, hiCh, previewing, flip, feedsOpen, menuOpen, onBack, addToWall, togglePause, toggleMute, togglePip };
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      const s = keyState.current;
      if (!s.active) return;
      switch (e.key) {
        case 'ArrowDown': s.move(1); break;
        case 'ArrowUp': s.move(-1); break;
        case 'Enter': if (s.previewing) s.tune(s.hiCh); else return; break;
        case 'PageDown': s.flip(1); break;
        case 'PageUp': s.flip(-1); break;
        case 'f': case 'F': setFeedsOpen(o => !o); setMenuOpen(false); break;
        case 'w': case 'W': s.addToWall(); break;
        case 'g': case 'G': setGuideHidden(h => !h); break;
        case ' ': s.togglePause(); break;
        case 'm': case 'M': s.toggleMute(); break;
        case 'p': case 'P': s.togglePip(); break;
        case 'Escape':
          if (s.feedsOpen || s.menuOpen) { setFeedsOpen(false); setMenuOpen(false); setConfirmKey(null); }
          else if (s.previewing) setHi(null);
          else if (!document.fullscreenElement) s.onBack?.();
          break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (videoRef.current) videoRef.current.muted = muted; }, [muted]);

  // ---------- what the info column shows ----------
  const subject = previewing ? hiCh : guideCh;
  // What is actually playing, for the picture's own label (the info column follows the preview).
  const playingNow = guideCh ? programAt(listOf(guideCh), now) : null;
  const playingLeft = playingNow ? Math.max(0, Math.round((t(playingNow.stop) - now) / MIN)) : 0;
  const subjectList = listOf(subject);
  const onNow = subject ? programAt(subjectList, now) : null;
  const next = subject ? nextAfter(subjectList, onNow, now) : null;
  const progress = onNow ? Math.min(100, ((now - t(onNow.start)) / (t(onNow.stop) - t(onNow.start))) * 100) : 0;
  const minsLeft = onNow ? Math.max(0, Math.round((t(onNow.stop) - now) / MIN)) : 0;
  const updatedMin = lineup?.guideUpdatedAt ? Math.round((now - t(lineup.guideUpdatedAt)) / MIN) : null;
  const playingName = guideCh?.name || selectedChannel?.name || '';
  const playingNum = guideCh?.number;
  const earlierFails = feeds.slice(0, feedIdx).map((f, i) => ({ f, i, why: failed[feedKey(f)] })).filter(x => x.why);
  const feedReading = readingOf(probes[feedKey(feed)]) || (quality?.resolution ? `${quality.width && quality.height ? `${quality.width}×${quality.height}` : quality.resolution}` : null);
  const pbLabel = PLAYBACK.find(p => p.id === playback)?.label || 'TS';

  if (!selectedChannel) {
    return (
      <div className="wp-root">
        <div className="wp-empty">
          <h2>Nothing playing</h2>
          <p>Pick a channel in the Guide, Channels or Live Events to watch it here.</p>
          {onBack && <button type="button" className="wp-btn primary" onClick={onBack}>{backLabel}</button>}
        </div>
      </div>
    );
  }

  return (
    <div className={`wp-root ${guideHidden ? 'theatre' : ''}`}>
      <div className="wp-main">
        <header className="wp-top">
          <button type="button" className="wp-btn quiet" onClick={onBack} title="Back (Esc)">
            <Icon d={I.back} />{backLabel}
          </button>
          <div className="wp-crumb">
            {guideCh && <><span className="sep">/</span><span>{guideCh.category}</span></>}
            <span className="sep">/</span>
            <b>{playingNum ? `${playingNum} ` : ''}{playingName}</b>
          </div>
          <span className="wp-sp" />
          {updatedMin !== null && (
            <span className="wp-pill" title="When the background sync last loaded new listings">
              <i aria-hidden="true" />Guide updated {updatedMin < 1 ? 'just now' : updatedMin < 60 ? `${updatedMin} min ago` : `${Math.floor(updatedMin / 60)}h ago`}
            </span>
          )}
          <span className="wp-clock num">{fmt(now)}</span>
        </header>

        <section className="wp-upper">
          <div className="wp-stage" ref={stageRef}>
            {gaveUp ? (
              <div className="wp-gaveup">
                <h2>Couldn&rsquo;t play {playingName}</h2>
                <p>{gaveUp.tried > 1 ? `All ${gaveUp.tried} feeds were tried; the last one ${gaveUp.reason}.` : `The feed ${gaveUp.reason}.`}</p>
                <div className="wp-row">
                  <button type="button" className="wp-btn primary" onClick={retry}>Try again</button>
                  <button type="button" className="wp-btn" onClick={() => setFeedsOpen(true)}>Feeds</button>
                </div>
              </div>
            ) : sessionId && playChannel ? (
              <IPTVPlayer
                key={`${feedKey(playChannel)}-${refreshKey}`}
                sessionId={sessionId}
                selectedChannel={playChannel}
                playbackMethod={playback}
                matchedChannels={matchedChannels}
                theatreMode
                muted={muted || volume === 0}
                volume={volume}
                onQualityDetected={setQuality}
                onStreamPlaying={() => setPlaying(true)}
                onStreamDead={handleStreamDead}
                onVideoElement={onVideoElement}
                cumulativeFailuresRef={cumulativeFailuresRef}
                recoveryCycleRef={recoveryCycleRef}
                useResilientProxy
              />
            ) : (
              <div className="wp-gaveup"><p>Starting a session…</p></div>
            )}
            <span className="wp-onair">
              <span className="wp-dot" aria-hidden="true" />{playingNum ? `${playingNum} · ` : ''}{playingName}
            </span>
            {feedReading && <span className="wp-q num"><b>{quality?.resolution || 'Feed'}</b>{feedReading}</span>}
            {pip && (
              <div className="wp-pipnote" role="status">
                <Icon d={I.pip} className="wp-i lg" />
                <b>Playing in picture-in-picture</b>
                <span>It stays on top while you use other pages and sites.</span>
                <button type="button" className="wp-btn primary" onClick={togglePip}>Bring it back<kbd>P</kbd></button>
              </div>
            )}
            {tuning && (
              <div className="wp-tuning" role="status"><div><b>{tuning.number}</b><span>Tuning to {tuning.name}…</span></div></div>
            )}
            <div className={`wp-ctrl ${previewing ? 'pin' : ''}`}>
              <button type="button" className="wp-btn quiet icon" onClick={togglePause} title={paused ? 'Play (Space)' : 'Pause (Space)'}>
                <Icon d={paused ? I.play : I.pause} />
              </button>
              <button type="button" className="wp-btn quiet icon" onClick={toggleMute} title={muted ? 'Unmute (M)' : 'Mute (M)'}>
                <Icon d={muted || volume === 0 ? I.mute : I.vol} />
              </button>
              <input type="range" className="wp-vol" min="0" max="1" step="0.05" aria-label="Volume"
                value={muted ? 0 : volume} onChange={(e) => changeVolume(parseFloat(e.target.value))}
                style={{ '--v': `${(muted ? 0 : volume) * 100}%` }} />
              <span className="wp-ctrl-t">
                {!playing && !gaveUp ? 'Connecting…' : playingNow && (
                  <>
                    <span className="lbl">{previewing ? `Playing on ${playingNum || playingName}` : 'Now'}</span>
                    <b>{playingNow.title}</b>
                    <span className="left num">{playingLeft} min left</span>
                  </>
                )}
              </span>
              <span className="wp-sp" />
              <button type="button" className="wp-btn quiet icon" onClick={() => setGuideHidden(h => !h)} title={guideHidden ? 'Show guide (G)' : 'Hide guide (G)'}>
                <Icon d={I.guide} />
              </button>
              {pipSupported && (
                <button type="button" className={`wp-btn quiet icon ${pip ? 'on' : ''}`} onClick={togglePip}
                  title={pip ? 'Bring the video back (P)' : 'Picture-in-picture: keep watching on other pages and sites (P)'}>
                  <Icon d={I.pip} />
                </button>
              )}
              <button type="button" className="wp-btn quiet icon" onClick={fullscreen} title="Full screen">
                <Icon d={I.full} />
              </button>
            </div>
          </div>

          <aside className="wp-info">
            <div className={`wp-pane ${previewing ? 'peek' : ''}`} key={subject?.key || 'none'}>
              <div className={`wp-state ${previewing ? 'peek' : 'watch'}`}>
                {previewing ? <><span className="wp-ring" aria-hidden="true" />Previewing</> : <><span className="wp-dot" aria-hidden="true" />Watching</>}
                {onFixGuide && (
                  <button type="button" className="wp-fix" onClick={fixGuide} title="Open the matcher for this channel in the IPTV Editor">
                    Guide data wrong? Fix in Editor <Icon d={I.ext} />
                  </button>
                )}
              </div>
              <div className="wp-chrow">
                {(subject?.logo || selectedChannel.logo) && (
                  <img className={`wp-logo ${subject?.logoDarkInk ? 'ink' : ''}`} src={subject?.logo || selectedChannel.logo} alt="" />
                )}
                <span className="nm"><b>{subject?.number ? `${subject.number} · ` : ''}{subject?.name || playingName}</b></span>
                {subject?.category && <span className="wp-tag">{subject.category}</span>}
              </div>
              {onNow ? (
                <>
                  <h1>{onNow.title}</h1>
                  {(onNow.episode || onNow.subTitle) && (
                    <div className="wp-ep">{[onNow.episode, onNow.subTitle && `“${onNow.subTitle}”`].filter(Boolean).join(' · ')}</div>
                  )}
                  <div className="wp-meta num">
                    {(onNow.isLive) && <span className="wp-live">LIVE</span>}
                    <span>{fmt(onNow.start)}–{fmt(onNow.stop)}</span>
                    <span className={`wp-bar ${onNow.isLive ? 'red' : ''}`}><i style={{ width: `${progress}%` }} /></span>
                    <span className="left">{minsLeft} min left</span>
                  </div>
                  {onNow.description
                    ? <p className="wp-desc">{onNow.description}</p>
                    : <p className="wp-desc none">No description in the guide.</p>}
                  {next && <div className="wp-next">Next <b className="num">{fmt(next.start)}</b> · {next.title}{next.subTitle ? ` · “${next.subTitle}”` : ''}</div>}
                </>
              ) : (
                <>
                  <h1>{subject?.name || playingName}</h1>
                  <p className="wp-desc none">
                    {!lineup && !lineupError ? 'Loading the guide…'
                      : lineupError ? `Couldn't load the guide: ${lineupError}`
                        : subject ? 'No listings for this channel right now.'
                          : 'This channel isn’t in your guide yet, so there are no listings to show.'}
                  </p>
                </>
              )}
              <div className="wp-grow" />

              {previewing ? (
                <div className="wp-actions">
                  <button type="button" className="wp-btn primary span" onClick={() => tune(hiCh)}>
                    Tune to {hiCh?.number} {hiCh?.name}<kbd>Enter</kbd>
                  </button>
                  <button type="button" className="wp-btn span" onClick={() => setHi(null)}>
                    Keep watching {playingName}<kbd>Esc</kbd>
                  </button>
                </div>
              ) : (
                <>
                  <div className="wp-feedwrap">
                    <button type="button" className="wp-feedbox" aria-expanded={feedsOpen} aria-controls="wp-feeds"
                      onClick={() => { setFeedsOpen(o => !o); setMenuOpen(false); }}>
                      <span className="k"><i className={gaveUp ? 'bad' : playing ? 'good' : 'wait'} />Feed {feedIdx + 1} of {feeds.length}</span>
                      <span className="h">{feed?.name ? `${feed.name.trim()} · ` : ''}{hostOf(feed?.sourceName) || 'this account'}</span>
                      {feedReading && <span className="r num">{feedReading}</span>}
                      {earlierFails.length > 0 && (
                        <span className="note"><i />{earlierFails.map(x => `#${x.i + 1} ${hostOf(x.f.sourceName)} ${x.why}`).join(' · ')} · switched</span>
                      )}
                      <span className="rt"><kbd>F</kbd><Icon d={I.down} /></span>
                    </button>
                    {feedsOpen && (
                      <div className="wp-pop wp-feeds" id="wp-feeds" role="dialog" aria-label="Feeds">
                        <div className="fhead">
                          <div>
                            <h2>Feeds for {playingName}</h2>
                            <span className="sub">{feeds.length} feed{feeds.length === 1 ? '' : 's'}, one per account, best first</span>
                          </div>
                          <span className="wp-sp" />
                          {feeds.length > 1 && (
                            <button type="button" className="wp-btn sm" onClick={testAll}>{testingAll ? 'Stop' : 'Test all'}</button>
                          )}
                          <button type="button" className="wp-btn quiet icon sm" onClick={() => setFeedsOpen(false)} title="Close (Esc)"><Icon d={I.x} /></button>
                        </div>
                        <ul className="flist">
                          {feeds.map((f, i) => {
                            const key = feedKey(f);
                            const q = probes[key];
                            const isOn = i === feedIdx;
                            const why = failed[key];
                            const shared = sharesAccount(f);
                            return (
                              <li key={key} className={`feed ${isOn ? 'on' : ''} ${why ? 'failed' : ''}`}>
                                <span className="no num">{i + 1}</span>
                                <span className="nm">
                                  <b>{hostOf(f.sourceName) || 'Account'}</b>
                                  <span>{(f.name || '').trim()}</span>
                                </span>
                                <span className="st">
                                  {isOn ? <span className="ok">{gaveUp ? 'Stopped' : playing ? 'Playing' : 'Connecting'}</span>
                                    : q?.status === 'testing' ? <><span className="wp-spin" />Reading</>
                                      : <button type="button" className="wp-btn sm" onClick={() => (shared ? setConfirmKey(key) : playFeed(i))}>Play</button>}
                                </span>
                                {why && <span className="msg bad">Didn&rsquo;t play: {why}</span>}
                                {q && q.status !== 'testing' && (
                                  <span className={`msg ${q.status === 'passed' ? '' : 'bad'} num`}>
                                    {q.status === 'passed' ? readingOf(q) : `Test failed: ${q.error || 'no video'}`}
                                  </span>
                                )}
                                {!isOn && !q && (
                                  <span className="msg faint">
                                    <button type="button" className="wp-link" onClick={() => (shared ? setConfirmKey(`test:${key}`) : testOne(f))}>Test</button>
                                    {' '}reads about 5 seconds of this feed
                                  </span>
                                )}
                                {shared && (
                                  <span className="msg warn"><Icon d={I.warn} className="wp-i sm" />A Multi-View tile is using this account. Many accounts allow one connection, so this may stop that tile.</span>
                                )}
                                {(confirmKey === key || confirmKey === `test:${key}`) && (
                                  <span className="confirm">
                                    <button type="button" className="wp-btn sm primary" onClick={() => {
                                      setConfirmKey(null);
                                      if (confirmKey === key) playFeed(i); else testOne(f);
                                    }}>{confirmKey === key ? 'Switch anyway' : 'Test anyway'}</button>
                                    <button type="button" className="wp-btn sm" onClick={() => setConfirmKey(null)}>Cancel</button>
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                        {feeds.length > 1 && (
                          <div className="ffoot">Test all skips the playing feed and accounts a Multi-View tile is using.</div>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="wp-actions">
                    <button type="button" className="wp-btn primary span" onClick={addToWall}>
                      <Icon d={I.plus} />Add to Multi-View<kbd>W</kbd>
                    </button>
                    <button type="button" className="wp-btn" onClick={openInVlc} title="Copy a link VLC can open">
                      <Icon d={I.ext} />Open in VLC
                    </button>
                    <div className="wp-menuwrap">
                      <button type="button" className="wp-btn full" aria-haspopup="menu" aria-expanded={menuOpen}
                        onClick={() => { setMenuOpen(o => !o); setFeedsOpen(false); }}>
                        <Icon d={I.sliders} />Playback · {pbLabel}<Icon d={I.down} className="wp-i sm end" />
                      </button>
                      {menuOpen && (
                        <div className="wp-pop wp-menu" role="menu">
                          <div className="mh">Player</div>
                          {PLAYBACK.map(p => (
                            <button key={p.id} type="button" role="menuitemradio" aria-checked={playback === p.id}
                              onClick={() => { setPlayback(p.id); setMenuOpen(false); playFeed(feedIdx); }}>
                              <Icon d={I.check} className="wp-i ck" />
                              <span>{p.label}<small>{p.hint}</small></span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </aside>
        </section>

        {!guideHidden && (
          <section className="wp-guide" aria-label="What else is on">
            <div className="wp-ghead">
              <span className="lbl">
                {new Date(now).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                {channels.length > 0 && <span className="faint num"> · {cursor + 1} of {channels.length}</span>}
              </span>
              <div className="wp-ticks">
                {ticks.map(tk => <span key={tk} className="num" style={{ left: `${pct(tk)}%` }}>{fmtTick(tk)}</span>)}
              </div>
            </div>
            <div className="wp-gbody" ref={stripRef}>
              {!lineup && !lineupError && Array.from({ length: ROWS }, (_, i) => <div key={i} className="wp-row skel"><span /><span /></div>)}
              {lineupError && <div className="wp-gmsg">Couldn&rsquo;t load the guide: {lineupError} <button type="button" className="wp-link" onClick={loadLineup}>Try again</button></div>}
              {rows.map((c, i) => {
                const ri = first + i;
                const isPlaying = ri === playingIdx;
                const isHi = ri === cursor;
                const list = listOf(c).filter(p => t(p.stop) > winStart && t(p.start) < winEnd);
                return (
                  <div key={c.key} className={`wp-row ${isHi ? 'hi' : ''} ${isPlaying ? 'playing' : ''}`}>
                    <button type="button" className="wp-chl" onClick={() => (isHi ? tune(c) : setHi(ri === playingIdx ? null : ri))}
                      onDoubleClick={() => tune(c)} title={isPlaying ? `${c.name} (playing)` : `Preview ${c.name}; click again to tune`}>
                      <span className="n num">{c.number}</span>
                      {c.logo ? <img className={`wp-logo ${c.logoDarkInk ? 'ink' : ''}`} src={c.logo} alt="" /> : <span className="wp-logo" />}
                      <span className="nm">
                        <b>{c.name}</b>
                        {isPlaying && <small><span className="wp-dot" aria-hidden="true" />Watching</small>}
                      </span>
                    </button>
                    <div className="wp-lane">
                      {list.length === 0 && <div className="wp-cell none" style={{ left: 0, width: '100%' }}><b>No listings</b></div>}
                      {list.map(p => {
                        const l = pct(t(p.start)), r = pct(t(p.stop));
                        const on = t(p.start) <= now && t(p.stop) > now;
                        return (
                          <button type="button" key={p.start} className={`wp-cell ${on ? 'now' : ''} ${t(p.stop) <= now ? 'past' : ''} ${on && isHi ? 'f' : ''}`}
                            style={{ left: `calc(${l}% + 3px)`, width: `calc(${r - l}% - 6px)` }}
                            onClick={() => (isHi ? (on ? tune(c) : null) : setHi(ri === playingIdx ? null : ri))}
                            onDoubleClick={() => tune(c)}>
                            <b>
                              {on && isPlaying && <span className="wp-dot" aria-hidden="true" />}
                              {on && p.isLive && <span className="wp-live">LIVE</span>}
                              <span className="tt">{p.title}</span>
                              {p.episode && <span className="ep">{p.episode}</span>}
                            </b>
                            <span className="tm num">{t(p.start) < winStart ? '← ' : ''}{fmt(p.start).replace(/\s?[AP]M$/i, '')}–{fmt(p.stop).replace(/\s?[AP]M$/i, '')}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {now >= winStart && now < winEnd && rows.length > 0 && (
                <div className="wp-nowline" style={{ left: `calc(var(--wp-label) + (100% - var(--wp-label)) * ${pct(now) / 100})` }}>
                  <span className="num">{fmt(now).replace(/\s?[AP]M$/i, '')}</span>
                </div>
              )}
            </div>
          </section>
        )}

        <footer className="wp-hints">
          <span><kbd>↑</kbd><kbd>↓</kbd>Preview</span>
          <span><kbd>Enter</kbd>Tune</span>
          <span><kbd>PgUp</kbd><kbd>PgDn</kbd>Flip now</span>
          <span><kbd>F</kbd>Feeds</span>
          <span><kbd>W</kbd>Wall</span>
          <span><kbd>G</kbd>{guideHidden ? 'Show guide' : 'Hide guide'}</span>
          <span><kbd>Space</kbd>Pause</span>
          <span><kbd>M</kbd>Mute</span>
          {pipSupported && <span><kbd>P</kbd>Picture-in-picture</span>}
        </footer>
      </div>
    </div>
  );
}
