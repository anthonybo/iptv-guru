import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { effectiveHeight } from './playbackLabels';

/**
 * StreamPlayer — now a thin wrapper around <video>. Everything weird
 * about codecs/containers is solved server-side by the transmux
 * pipeline (see backend/services/ffmpegService.js + the tier picker
 * in utils/browserCapabilities.js). By the time a URL gets here it's
 * either:
 *   - a direct passthrough of a browser-native mp4/mkv-h264, OR
 *   - a fragmented MP4 stream from /api/vod-stream/transmux/...
 * Both play via plain <video src=...> with native seek + controls.
 * `tierLabel` is just a human-readable string from the picker so the
 * UI can surface "Transmuxing (TS → fMP4)" etc. when the user wants
 * to know what's happening.
 */
// startAt (2026-11-25, Resume): seconds to start from. A direct file seeks once
// its metadata loads; a transmuxed stream can't seek before it starts, so the
// server starts it there (?t=) and positions are reported with that offset.
// onProgress(position, duration, force) reports where playback is (Continue Watching).
const withStart = (src, startAt) => {
  if (!startAt || !/\/transmux\//.test(src)) return { url: src, offset: 0 };
  return { url: `${src}${src.includes('?') ? '&' : '?'}t=${Math.floor(startAt)}`, offset: Math.floor(startAt) };
};

// onStuck(position, reason): the stream errored, or played without moving for STALL_MS; the page can switch copies.
// Switching copy costs 10-17 s on these providers, so it has to be worth it (2026-12-23: a copy
// playing without a dropped frame was swapped out until every copy was used up).
//   - frozen while playing: STALL_MS. The server reconnects a silent provider by itself in 7-8 s
//     (vodUpstreamRelay.js), so this waits longer than that.
//   - starting, or landing on a new spot: START_MS. It takes three requests (the head, the index at
//     the end of the file, the spot), 2.5 s each at best on lordstreams and proxpanel.
//   - either one while data is still arriving: SLOW_MS.
//   - running dry: under LOW_BUFFER_S ahead and nothing for NO_DATA_MS, but only while the browser is
//     asking for data. It stops asking when it has enough (networkState idle): that isn't trouble.
const STALL_MS = 12 * 1000;
const START_MS = 15 * 1000;
const SLOW_MS = 40 * 1000;
const FLOWING_MS = 3 * 1000; // data arrived this recently: still arriving
const LOW_BUFFER_S = 8;
const NO_DATA_MS = 10 * 1000;
// Reported again this long after the last report if this player is still the one stuck. It used
// to report once per source: a copy that stalled while nothing else was free, then played on,
// froze for good the next time (2026-12-23, Tropic Thunder at 10:02). Longer than a probe
// (15 s), so a switch already under way isn't reported twice.
const REPORT_AGAIN_MS = 20 * 1000;

// A transmuxed stream (/transmux/) is a live pipe with no length, so the <video>
// timeline can't seek it. durationHint (the server's probe of the file) gives it a
// timeline of our own: seeking restarts the pipe at that time (?t=), as Plex does.
const isPiped = (src) => /\/transmux\//.test(String(src || ''));
const clock = (s) => {
  const t = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(x).padStart(2, '0')}`;
};

// muted / onReady: used by HandoffPlayer to load the next copy hidden and swap once it plays.
// chrome="none" (2026-11-26, GuruPlayer): no browser controls and no seek bar of its own; the
// player around it draws them, reads onState({ pos, duration, paused, buffered, waiting }) and
// drives this one through its ref (toggle, play, pause, seek). volume is 0..1.
const StreamPlayer = forwardRef(({ src, poster, onVlcLink, onHeightChange, startAt = 0, onProgress, onStuck, durationHint, muted = false, volume = 1, onReady, chrome = 'native', onState }, ref) => {
  const videoRef = useRef(null);
  const [loadError, setLoadError] = useState(null);
  const progressRef = useRef(onProgress);
  progressRef.current = onProgress;
  const stuckRef = useRef(onStuck);
  stuckRef.current = onStuck;
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  // Seeking a piped stream: { src, t } restarts it at t. A new src starts from startAt again.
  const [restart, setRestart] = useState(null);
  const from = restart && restart.src === src ? restart.t : startAt;
  const offsetRef = useRef(0);
  // The spot a direct file is on its way to (2026-11-26). It plays from 0:00 until its metadata
  // arrives and the jump lands; meanwhile that spot is the position, not 0:00. Reporting 0:00
  // there made Try again restart a stand-up special from the top and save 0:13 over 3:25.
  const headingRef = useRef(0);
  const [pos, setPos] = useState(0);
  const [scrub, setScrub] = useState(null); // the slider while dragging
  // A copy loaded hidden (HandoffPlayer) is unmuted on this same element when it takes over.
  useEffect(() => { if (videoRef.current) videoRef.current.muted = muted; }, [muted]);
  useEffect(() => { if (videoRef.current) videoRef.current.volume = Math.max(0, Math.min(1, volume)); }, [volume]);
  const stateRef = useRef(onState);
  stateRef.current = onState;
  // Read through a ref: a copy loaded hidden gets onHeightChange only when it takes over, after
  // its metadata arrived, so it reports its height then (review, 2026-11-26).
  const heightRef = useRef(onHeightChange);
  heightRef.current = onHeightChange;
  useEffect(() => {
    const v = videoRef.current;
    const h = v && effectiveHeight(v.videoHeight, v.videoWidth);
    if (h && onHeightChange) onHeightChange(h);
  }, [onHeightChange]);

  useEffect(() => {
    setLoadError(null);
    heightRef.current?.(null);
    if (!videoRef.current || !src) return undefined;
    // The user's Play-button click is a valid gesture for autoplay,
    // but the element doesn't always reach .play() on its own — calling
    // it here removes the need for a second click on native controls.
    const { url, offset } = withStart(src, from);
    offsetRef.current = offset;
    setPos(offset);
    videoRef.current.src = url;
    const p = videoRef.current.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => { /* autoplay blocked — user can click */ });
    }
    const onMeta = () => {
      const v = videoRef.current;
      const h = effectiveHeight(v?.videoHeight, v?.videoWidth);
      if (h) heightRef.current?.(h);
    };
    const el = videoRef.current;
    let sought = false;
    headingRef.current = !offset && from > 0 ? from : 0;
    const at = () => headingRef.current || el.currentTime + offset;
    const seekOnce = () => {
      if (sought || offset || !from) return;
      sought = true;
      try { el.currentTime = from; } catch (_) { headingRef.current = 0; /* not seekable: plays from the start */ }
    };
    const landed = () => { if (sought) headingRef.current = 0; };
    const total = () => (Number.isFinite(el.duration) ? el.duration + offset : null);
    const emit = () => {
      if (!stateRef.current) return;
      const b = el.buffered;
      let buffered = 0;
      for (let i = 0; i < (b?.length || 0); i += 1) if (b.start(i) <= el.currentTime + 0.5) buffered = Math.max(buffered, b.end(i));
      stateRef.current({
        pos: at(),
        duration: isPiped(src) && Number(durationHint) > 0 ? Number(durationHint) : total(),
        paused: el.paused,
        buffered: buffered + offset,
        waiting: !el.paused && el.readyState < 3,
      });
    };
    const STATE_EVENTS = ['play', 'pause', 'progress', 'waiting', 'playing', 'loadedmetadata', 'durationchange', 'seeked', 'canplay'];
    STATE_EVENTS.forEach((e) => el.addEventListener(e, emit));
    const report = (force) => () => progressRef.current?.(at(), total(), force);
    const onTime = () => { setPos(at()); report(false)(); emit(); };
    const onStop = report(true);
    // Stalls: playing, but the clock hasn't moved for STALL_MS, means this copy isn't
    // delivering. Checked by a watchdog, not the 'waiting' event: on 2026-11-25 a copy
    // froze with no 'waiting' at all (the server stopped sending, connection left open)
    // and nothing switched. Reported again every REPORT_AGAIN_MS while it lasts.
    let reportedAt = -Infinity;
    let lastAt = el.currentTime;
    let lastMove = Date.now();
    const giveUp = (reason) => {
      // No handler: a switch is under way (HandoffPlayer). Not a report, so ask again after it.
      if (!stuckRef.current || Date.now() - reportedAt < REPORT_AGAIN_MS) return;
      reportedAt = Date.now();
      const q = el.getVideoPlaybackQuality?.();
      // Sent to the server log, so a freeze on another computer can be explained from here.
      console.warn(`[vod] ${reason} · ${String(src).replace(/\?.*/, '')} · at ${at().toFixed(1)}s, clock ${el.currentTime.toFixed(1)}s, ahead ${ahead().toFixed(1)}s, `
        + `ready ${el.readyState}, network ${el.networkState}, seeking ${!!el.seeking}, settled ${settled}, no data for ${((Date.now() - lastData) / 1000).toFixed(1)}s, `
        + `still for ${((Date.now() - lastMove) / 1000).toFixed(1)}s, since start ${((Date.now() - startedAt) / 1000).toFixed(1)}s, hidden ${document.hidden}, `
        + `error ${el.error ? `${el.error.code} ${el.error.message || ''}` : 'none'}, frames ${q ? `${q.droppedVideoFrames}/${q.totalVideoFrames} dropped` : '?'}`);
      stuckRef.current(at(), reason);
    };
    const moved = () => { lastAt = el.currentTime; lastMove = Date.now(); };
    const startedAt = Date.now();
    let settled = false; // the picture has moved since it started or last sought
    const seeking = () => { settled = false; moved(); };
    let lastData = Date.now();
    const gotData = () => { lastData = Date.now(); };
    const ahead = () => {
      const b = el.buffered;
      for (let i = 0; i < (b?.length || 0); i += 1) if (b.start(i) <= el.currentTime + 0.5 && b.end(i) >= el.currentTime) return b.end(i) - el.currentTime;
      return 0;
    };
    const watchdog = setInterval(() => {
      if (el.paused || el.ended) { moved(); gotData(); return; } // the user paused: not a stall
      const now = Date.now();
      // Starving: still playing, but nothing has arrived for a while and the buffer is running out.
      const nearEnd = Number.isFinite(el.duration) && el.currentTime + ahead() >= el.duration - 1; // all of it is here
      if (settled && el.networkState === 2 && !nearEnd && el.currentTime > 1 && ahead() < LOW_BUFFER_S && now - lastData >= NO_DATA_MS && now - lastMove < STALL_MS) { giveUp('starving'); return; }
      if (el.currentTime !== lastAt) { if (!el.seeking && headingRef.current === 0) settled = true; moved(); return; }
      const wait = now - lastData < FLOWING_MS ? SLOW_MS : settled ? STALL_MS : START_MS;
      if (now - lastMove >= wait) giveUp('stalled');
    }, 1000);
    let ready = false;
    const onPlaying = () => { if (!ready) { ready = true; readyRef.current?.(); } };
    el.addEventListener('progress', gotData);
    el.addEventListener('playing', onPlaying);
    const onFail = () => giveUp('error');
    el.addEventListener('play', moved);
    el.addEventListener('seeking', seeking);
    el.addEventListener('error', onFail);
    videoRef.current.addEventListener('loadedmetadata', onMeta);
    videoRef.current.addEventListener('loadedmetadata', seekOnce);
    el.addEventListener('seeked', landed);
    videoRef.current.addEventListener('resize', onMeta);
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('pause', onStop);
    el.addEventListener('ended', onStop);
    return () => {
      try {
        if (at() > 0) onStop();
        clearInterval(watchdog);
        STATE_EVENTS.forEach((e) => el.removeEventListener(e, emit));
        el.removeEventListener('progress', gotData);
        el.removeEventListener('playing', onPlaying);
        el.removeEventListener('play', moved);
        el.removeEventListener('seeking', seeking);
        el.removeEventListener('error', onFail);
        el.removeEventListener('loadedmetadata', onMeta);
        el.removeEventListener('loadedmetadata', seekOnce);
        el.removeEventListener('seeked', landed);
        el.removeEventListener('timeupdate', onTime);
        el.removeEventListener('pause', onStop);
        el.removeEventListener('ended', onStop);
        el.removeEventListener('resize', onMeta);
        el.src = '';
      } catch (_) {}
    };
    // onHeightChange intentionally not in deps — it's a stable
    // callback from the parent and including it would re-mount the
    // <video> every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, from]);

  const piped = isPiped(src) && Number(durationHint) > 0;
  const seekTo = (t) => setRestart({ src, t: Math.max(0, Math.min(Math.floor(t), Math.floor(Number(durationHint)) - 5)) });

  useImperativeHandle(ref, () => ({
    play: () => { const p = videoRef.current?.play(); if (p?.catch) p.catch(() => {}); },
    pause: () => videoRef.current?.pause(),
    toggle: () => { const v = videoRef.current; if (!v) return; if (v.paused) { const p = v.play(); if (p?.catch) p.catch(() => {}); } else v.pause(); },
    // A converted stream restarts there (?t=); a file seeks in place.
    seek: (t) => {
      const v = videoRef.current;
      if (!v) return;
      if (piped) { seekTo(t); return; }
      if (isPiped(src)) return; // converted, length unknown: can't seek
      headingRef.current = 0; // your seek wins over the spot it was heading to
      const max = Number.isFinite(v.duration) ? v.duration - 1 : t;
      v.currentTime = Math.max(0, Math.min(t, max));
    },
    canSeek: () => piped || !isPiped(src),
  }), [piped, src, durationHint]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = scrub ?? pos;

  // Surface real media errors so the user knows when something failed
  // (vs the previous silent-poster behavior with unsupported codecs).
  const handleVideoError = () => {
    const code = videoRef.current?.error?.code;
    const map = {
      1: 'Playback aborted',
      2: 'Network error fetching stream',
      3: 'Decode error (codec issue)',
      4: 'Source not supported — try a different account or use VLC'
    };
    setLoadError(map[code] || `Playback error (code ${code || '?'})`);
  };

  if (!src) return null;
  const bare = chrome === 'none';
  return (
    <div className={bare ? 'h-full w-full' : undefined}>
    <div className={bare ? 'relative h-full w-full bg-black' : 'relative aspect-video w-full rounded-lg overflow-hidden border border-slate-800 bg-black'}>
      <video
        ref={videoRef}
        poster={poster || undefined}
        controls={!bare}
        muted={muted}
        playsInline
        preload="metadata"
        className={bare ? 'h-full w-full object-contain' : 'w-full h-full'}
        onError={handleVideoError}
      />
      {loadError && (
        <div className={`absolute inset-x-0 ${bare ? 'top-24 z-[5] mx-auto max-w-xl' : 'bottom-12 mx-4'} rounded-md bg-rose-950/85 ring-1 ring-rose-500/40 px-3 py-2 backdrop-blur-sm flex items-start gap-3`}>
          <p className="flex-1 font-mono text-[11px] text-rose-200">{loadError}</p>
          {onVlcLink && (
            <button
              type="button"
              onClick={onVlcLink}
              className="flex-shrink-0 font-mono text-[10px] uppercase tracking-[0.14em] px-2 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 ring-1 ring-rose-400/40 text-rose-100"
            >
              Open in VLC
            </button>
          )}
        </div>
      )}
    </div>
    {piped && !bare && (
      <div className="mt-2 flex items-center gap-3 rounded-lg bg-white/[0.04] px-3 py-2" aria-label="Seek">
        <button type="button" onClick={() => seekTo(pos - 10)} className="h-8 rounded-md px-2 text-[13px] font-semibold text-white/80 hover:bg-white/10 hover:text-white" aria-label="Back 10 seconds">−10 s</button>
        <span className="w-14 text-right font-mono text-[12px] tabular-nums text-white/70">{clock(shown)}</span>
        <input
          type="range"
          min={0}
          max={Math.floor(Number(durationHint))}
          step={1}
          value={Math.floor(shown)}
          onChange={(e) => setScrub(Number(e.target.value))}
          onPointerUp={(e) => { setScrub(null); seekTo(Number(e.currentTarget.value)); }}
          onKeyUp={(e) => { if (scrub != null) { setScrub(null); seekTo(Number(e.currentTarget.value)); } }}
          aria-label="Position"
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-red-600"
        />
        <span className="w-14 font-mono text-[12px] tabular-nums text-white/50">{clock(durationHint)}</span>
        <button type="button" onClick={() => seekTo(pos + 30)} className="h-8 rounded-md px-2 text-[13px] font-semibold text-white/80 hover:bg-white/10 hover:text-white" aria-label="Forward 30 seconds">+30 s</button>
      </div>
    )}
    </div>
  );
});
StreamPlayer.displayName = 'StreamPlayer';

export default StreamPlayer;
