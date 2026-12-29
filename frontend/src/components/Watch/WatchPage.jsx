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
import {
  MIN, STEP_MIN, SPAN_MIN, ROWS, MAX_REMOUNT_CYCLES, PROBE_CONCURRENCY, PLAYBACK_KEY, VOLUME_KEY,
  PLAYBACK, REASONS, t, fmt, floorTo, hostOf, feedKey, auth, programAt, nextAfter, findGuideChannel, readingOf
} from './watchUtils';
import { Icon, I } from './WatchIcons';
import useLineup from './useLineup';
import useWatchKeys from './useWatchKeys';
import StageControls from './StageControls';
import ProgramInfo from './ProgramInfo';
import FeedsPopover from './FeedsPopover';
import PlaybackMenu from './PlaybackMenu';
import GuideStrip from './GuideStrip';
import { applyMuted } from '../../utils/player/startVideo';
import ChannelList from '../Guide/ChannelList';
import useMediaQuery, { STACKED_QUERY } from '../../hooks/useMediaQuery';
import { copyToClipboard } from '../../utils/copyToClipboard';
import './WatchPage.css';

// Constants, helpers (watchUtils.js) and icons (WatchIcons.jsx) live next to this file.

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
  useEffect(() => { ensureFontsLoaded(); }, []);
  const stacked = useMediaQuery(STACKED_QUERY);   // one scrolling column, with the guide as a list
  const { lineup, lineupError, now, loadLineup } = useLineup();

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
    applyMuted(el, muted);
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
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen();
    else videoRef.current?.webkitEnterFullscreen?.(); // iPhones only let the video itself fill the screen
  };
  // A finger has no hover: a tap on the picture shows its controls for a while.
  const [tapped, setTapped] = useState(false);
  const tapTimer = useRef(null);
  const showControls = () => {
    if (!stacked) return;
    setTapped(true);
    clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => setTapped(false), 4000);
  };
  useEffect(() => () => clearTimeout(tapTimer.current), []);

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
    if (await copyToClipboard(url)) showToast('Stream link copied. In VLC: File → Open Network, then paste', 'success');
    else window.prompt('Copy this link into VLC (File → Open Network):', url);
  };
  const fixGuide = () => onFixGuide?.(playChannel || selectedChannel);

  // ---------- keys ----------
  const keyState = useRef({});
  keyState.current = { active, move, tune, hiCh, previewing, flip, feedsOpen, menuOpen, onBack, addToWall, togglePause, toggleMute, togglePip };
  useWatchKeys(keyState, { setFeedsOpen, setMenuOpen, setGuideHidden, setConfirmKey, setHi });
  useEffect(() => { if (videoRef.current) applyMuted(videoRef.current, muted); }, [muted]);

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
    <div className={`wp-root ${stacked ? 'stacked' : guideHidden ? 'theatre' : ''}`}>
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
          <div className={`wp-stage ${tapped || paused ? 'tapped' : ''}`} ref={stageRef} onClick={showControls}>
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
            <StageControls
              previewing={previewing} paused={paused} muted={muted} volume={volume} playing={playing} gaveUp={gaveUp}
              playingNow={playingNow} playingNum={playingNum} playingName={playingName} playingLeft={playingLeft}
              guideHidden={guideHidden} pip={pip} pipSupported={pipSupported}
              togglePause={togglePause} toggleMute={toggleMute} changeVolume={changeVolume}
              setGuideHidden={setGuideHidden} togglePip={togglePip} fullscreen={fullscreen}
            />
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
              <ProgramInfo
                subject={subject} selectedChannel={selectedChannel} playingName={playingName}
                onNow={onNow} next={next} progress={progress} minsLeft={minsLeft}
                lineup={lineup} lineupError={lineupError}
              />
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
                      <FeedsPopover
                        playingName={playingName} feeds={feeds} feedIdx={feedIdx} failed={failed} probes={probes}
                        gaveUp={gaveUp} playing={playing} testingAll={testingAll} testAll={testAll} testOne={testOne}
                        sharesAccount={sharesAccount} confirmKey={confirmKey} setConfirmKey={setConfirmKey}
                        playFeed={playFeed} setFeedsOpen={setFeedsOpen}
                      />
                    )}
                  </div>
                  <div className="wp-actions">
                    <button type="button" className="wp-btn primary span" onClick={addToWall}>
                      <Icon d={I.plus} />Add to Multi-View<kbd>W</kbd>
                    </button>
                    <button type="button" className="wp-btn" onClick={openInVlc} title="Copy a link VLC can open">
                      <Icon d={I.ext} />Open in VLC
                    </button>
                    <PlaybackMenu
                      menuOpen={menuOpen} setMenuOpen={setMenuOpen} setFeedsOpen={setFeedsOpen} pbLabel={pbLabel}
                      playback={playback} setPlayback={setPlayback} playFeed={playFeed} feedIdx={feedIdx}
                    />
                  </div>
                </>
              )}
            </div>
          </aside>
        </section>

        {stacked && (
          <section className="wp-list" aria-label="What else is on">
            <h2>What else is on</h2>
            {!lineup && !lineupError && <p>Loading the guide…</p>}
            {lineupError && <p>Couldn&rsquo;t load the guide: {lineupError} <button type="button" className="wp-link" onClick={loadLineup}>Try again</button></p>}
            <ChannelList channels={channels} listOf={listOf} now={now} playingKey={guideCh?.key} onPick={tune} />
          </section>
        )}
        {!guideHidden && !stacked && (
          <GuideStrip
            now={now} channels={channels} cursor={cursor} ticks={ticks} pct={pct} stripRef={stripRef}
            lineup={lineup} lineupError={lineupError} loadLineup={loadLineup}
            rows={rows} first={first} playingIdx={playingIdx} listOf={listOf}
            winStart={winStart} winEnd={winEnd} tune={tune} setHi={setHi}
          />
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
