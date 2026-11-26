import React, { useEffect, useRef, useState } from 'react';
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
// 5 s with the clock stopped while playing; and earlier still when data stops arriving while
// less than LOW_BUFFER_S is buffered ahead (the picture hasn't frozen yet: switch before it does).
const STALL_MS = 5 * 1000;
const LOW_BUFFER_S = 8;
const NO_DATA_MS = 4 * 1000;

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
const StreamPlayer = ({ src, poster, onVlcLink, onHeightChange, startAt = 0, onProgress, onStuck, durationHint, muted = false, onReady }) => {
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
  const [pos, setPos] = useState(0);
  const [scrub, setScrub] = useState(null); // the slider while dragging

  useEffect(() => {
    setLoadError(null);
    if (onHeightChange) onHeightChange(null);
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
      if (h && onHeightChange) onHeightChange(h);
    };
    const el = videoRef.current;
    let sought = false;
    const seekOnce = () => {
      if (sought || offset || !from) return;
      sought = true;
      try { el.currentTime = from; } catch (_) { /* not seekable: plays from the start */ }
    };
    const total = () => (Number.isFinite(el.duration) ? el.duration + offset : null);
    const report = (force) => () => progressRef.current?.(el.currentTime + offset, total(), force);
    const onTime = () => { setPos(el.currentTime + offset); report(false)(); };
    const onStop = report(true);
    // Stalls: playing, but the clock hasn't moved for STALL_MS, means this copy isn't
    // delivering. Checked by a watchdog, not the 'waiting' event: on 2026-11-25 a copy
    // froze with no 'waiting' at all (the server stopped sending, connection left open)
    // and nothing switched. Reported once per source.
    let gaveUp = false;
    let lastAt = el.currentTime;
    let lastMove = Date.now();
    const giveUp = (reason) => {
      if (gaveUp) return;
      gaveUp = true;
      stuckRef.current?.(el.currentTime + offset, reason);
    };
    const moved = () => { lastAt = el.currentTime; lastMove = Date.now(); };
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
      if (!nearEnd && el.currentTime > 1 && ahead() < LOW_BUFFER_S && now - lastData >= NO_DATA_MS && now - lastMove < STALL_MS) { giveUp('starving'); return; }
      if (el.currentTime !== lastAt) { moved(); return; }
      if (now - lastMove >= STALL_MS) giveUp('stalled');
    }, 1000);
    let ready = false;
    const onPlaying = () => { if (!ready) { ready = true; readyRef.current?.(); } };
    el.addEventListener('progress', gotData);
    el.addEventListener('playing', onPlaying);
    const onFail = () => giveUp('error');
    el.addEventListener('play', moved);
    el.addEventListener('seeking', moved);
    el.addEventListener('error', onFail);
    videoRef.current.addEventListener('loadedmetadata', onMeta);
    videoRef.current.addEventListener('loadedmetadata', seekOnce);
    videoRef.current.addEventListener('resize', onMeta);
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('pause', onStop);
    el.addEventListener('ended', onStop);
    return () => {
      try {
        if (el.currentTime > 0) onStop();
        clearInterval(watchdog);
        el.removeEventListener('progress', gotData);
        el.removeEventListener('playing', onPlaying);
        el.removeEventListener('play', moved);
        el.removeEventListener('seeking', moved);
        el.removeEventListener('error', onFail);
        el.removeEventListener('loadedmetadata', onMeta);
        el.removeEventListener('loadedmetadata', seekOnce);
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
  return (
    <div>
    <div className="relative aspect-video w-full rounded-lg overflow-hidden border border-slate-800 bg-black">
      <video
        ref={videoRef}
        poster={poster || undefined}
        controls
        muted={muted}
        playsInline
        preload="metadata"
        className="w-full h-full"
        onError={handleVideoError}
      />
      {loadError && (
        <div className="absolute inset-x-0 bottom-12 mx-4 rounded-md bg-rose-950/85 ring-1 ring-rose-500/40 px-3 py-2 backdrop-blur-sm flex items-start gap-3">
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
    {piped && (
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
};

export default StreamPlayer;
