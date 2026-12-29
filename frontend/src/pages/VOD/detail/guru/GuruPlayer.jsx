import React, { useCallback, useEffect, useRef, useState } from 'react';
import HandoffPlayer from '../HandoffPlayer';
import Scrubber, { clock } from './Scrubber';
import CopiesPanel, { CopySquares } from './CopiesPanel';
import Icon from './icons';

/**
 * The Guru player (2026-11-26, mock 5 in .impeccable/mocks/vod/player-5.html).
 *
 * Playing takes over the window, as Netflix does on the web: the picture, and
 * controls that float over it and hide when the mouse rests. What it adds is
 * the copies: the account and quality playing and a square per copy at the top;
 * while a copy is being replaced the picture dims and says where it is going,
 * then which account took over. The panel lists every copy to switch by hand,
 * quality, VLC, and this season's episodes. Near the end of an episode, the
 * next one is offered with a 10 s countdown.
 *
 * Keys: Space/K play-pause, ←/→ 10 s, F full screen, M mute, Esc closes.
 */
const HIDE_MS = 2500;
const NEXT_AT_S = 25; // the next episode is offered this close to the end
const COUNTDOWN_S = 10;
const VOLUME_KEY = 'guru-player-volume';
const readVolume = () => {
  try { const v = JSON.parse(localStorage.getItem(VOLUME_KEY)); return v && typeof v.volume === 'number' ? v : { volume: 1, muted: false }; } catch (_) { return { volume: 1, muted: false }; }
};

const btn = 'grid h-11 w-11 place-items-center rounded-full text-white/90 transition hover:scale-110 hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70';

export default function GuruPlayer({
  src, poster, startAt, restartKey, progressKey, onProgress, onStuck, onHeightChange, durationHint, onVlc,
  title, subtitle, account, copies, onPickCopy, episodes, next, notice, quality, probing, onClose, onRetry,
}) {
  const root = useRef(null);
  const player = useRef(null);
  const [st, setSt] = useState({ pos: startAt || 0, duration: null, paused: false, buffered: 0, waiting: true });
  const [idle, setIdle] = useState(false);
  const [panel, setPanel] = useState(false);
  const [full, setFull] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [sound, setSound] = useState(readVolume);
  const [toast, setToast] = useState(null);
  const [nextOff, setNextOff] = useState(false); // "Watch credits" for this episode
  const [count, setCount] = useState(null);
  const hideTimer = useRef(0);

  // Controls show on movement and hide after HIDE_MS while playing (not while paused or the panel is open).
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setIdle(true), HIDE_MS);
  }, []);
  useEffect(() => { wake(); return () => clearTimeout(hideTimer.current); }, [wake]);
  const showControls = !idle || st.paused || panel || !src;

  useEffect(() => { try { localStorage.setItem(VOLUME_KEY, JSON.stringify(sound)); } catch (_) { /* private window */ } }, [sound]);

  // The page behind doesn't scroll while the player is up.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  const touch = useRef(false);
  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else if (root.current?.requestFullscreen) root.current.requestFullscreen().catch(() => {});
    else root.current?.querySelector('video')?.webkitEnterFullscreen?.(); // iPhones only let the video itself fill the screen
  }, []);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  const seekBy = useCallback((d) => player.current?.seek((st.pos || 0) + d), [st.pos]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.('input, select, textarea')) return;
      if (e.key === ' ' || e.key === 'k' || e.key === 'K') { e.preventDefault(); player.current?.toggle(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-10); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(10); }
      else if (e.key === 'f' || e.key === 'F') toggleFull();
      else if (e.key === 'm' || e.key === 'M') setSound((s) => ({ ...s, muted: !s.muted }));
      else if (e.key === 'Escape' && !document.fullscreenElement) { if (panel) setPanel(false); else onClose(); }
      else return;
      wake();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [seekBy, toggleFull, wake, panel, onClose]);

  // A finished notice (switched, or no copy left) shows for a while; one under way stays.
  useEffect(() => {
    if (!notice?.text || notice.busy || notice.stuck) { setToast(null); return undefined; }
    setToast(notice.text);
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [notice?.text, notice?.busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = switching || notice?.busy;
  // Out of copies and reconnects: a card that stays until it plays again (3 s past where it stopped).
  const [stuckFrom, setStuckFrom] = useState(null);
  useEffect(() => { setStuckFrom(notice?.stuck ? st.pos : null); }, [notice?.stuck, notice?.text]); // eslint-disable-line react-hooks/exhaustive-deps
  const stuck = !!notice?.stuck && !(stuckFrom != null && st.pos > stuckFrom + 3 && !st.paused);
  const busyText = notice?.busy ? notice.text : 'Loading the next copy…';

  // Next episode: offered near the end, counting down; it starts at zero.
  useEffect(() => { setNextOff(false); setCount(null); }, [progressKey]);
  const nearEnd = !!next && Number(st.duration) > NEXT_AT_S * 2 && st.duration - st.pos <= NEXT_AT_S;
  const offerNext = nearEnd && !nextOff && !busy;
  useEffect(() => { setCount(offerNext ? COUNTDOWN_S : null); }, [offerNext]);
  useEffect(() => {
    if (count == null) return undefined;
    if (count <= 0) { next?.onPlay(); return undefined; }
    const t = setTimeout(() => setCount((c) => (c == null ? c : c - 1)), 1000);
    return () => clearTimeout(t);
  }, [count]); // eslint-disable-line react-hooks/exhaustive-deps

  const canSeek = !!player.current?.canSeek?.();
  const remaining = Number(st.duration) > 0 ? st.duration - st.pos : null;

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={subtitle ? `${title}, ${subtitle}` : title}
      className={`fixed inset-0 z-[80] select-none overflow-hidden bg-black text-white ${showControls ? '' : 'cursor-none'}`}
      onMouseMove={wake}
      onPointerDown={wake}
    >
      {/* The picture */}
      <div className={`absolute inset-0 transition-[filter] duration-500 ${busy || stuck ? 'blur-[2px] brightness-[.4]' : ''}`}>
        {src ? (
          <HandoffPlayer
            ref={player}
            chrome="none"
            src={src}
            poster={poster}
            startAt={startAt}
            restartKey={restartKey}
            progressKey={progressKey}
            onProgress={onProgress}
            onStuck={onStuck}
            onHeightChange={onHeightChange}
            durationHint={durationHint}
            onVlcLink={onVlc}
            muted={sound.muted}
            volume={sound.volume}
            onSwitching={setSwitching}
            onState={setSt}
          />
        ) : (
          poster && <img src={poster} alt="" className="h-full w-full object-cover opacity-40" />
        )}
      </div>
      {/* Click the picture to pause, double-click for full screen. A tap only brings up the controls. */}
      <button
        type="button"
        aria-label={st.paused ? 'Play' : 'Pause'}
        tabIndex={-1}
        className="absolute inset-0 cursor-[inherit]"
        onPointerDown={(e) => { touch.current = e.pointerType === 'touch'; }}
        onClick={() => { if (panel) setPanel(false); else if (!touch.current) player.current?.toggle(); }}
        onDoubleClick={toggleFull}
      />

      {/* Under way: finding a copy, or loading the next one */}
      {(busy || !src || (st.waiting && !st.paused)) && (
        <div className="pointer-events-none absolute inset-0 z-[4] grid place-items-center">
          {busy || !src ? (
            <div role="status" className="flex items-center gap-3 rounded-xl bg-black/60 px-5 py-3.5 text-[15px] shadow-[0_10px_30px_rgba(0,0,0,.45)] backdrop-blur-md">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/25 border-t-white motion-reduce:animate-none" aria-hidden="true" />
              {src ? busyText : (probing || 'Finding a copy that plays…')}
            </div>
          ) : (
            <span className="h-12 w-12 animate-spin rounded-full border-[3px] border-white/20 border-t-white motion-reduce:animate-none" aria-label="Loading" />
          )}
        </div>
      )}

      {/* Top: back, the account playing, its copies */}
      <div className={`absolute inset-x-0 top-0 z-[5] transition-opacity duration-300 ${showControls ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <div className="pointer-events-none absolute inset-0 h-32 bg-gradient-to-b from-black/75 to-transparent" />
        <div className="relative flex items-center gap-3 px-4 pt-3 sm:px-5">
          <button type="button" onClick={onClose} className={btn} aria-label={`Back to ${title}`}><Icon name="back" /></button>
          {account && (
            <span className="flex min-w-0 items-center gap-2 rounded-full bg-black/55 px-3 py-1.5 text-[13px] backdrop-blur-md">
              <span className={`h-2 w-2 flex-none rounded-full ${busy ? 'bg-amber-400' : 'bg-[#46d369]'}`} aria-hidden="true" />
              <b className="truncate font-semibold">{account.name}</b>
              {account.detail && <span className="whitespace-nowrap text-white/55">{account.detail}</span>}
            </span>
          )}
          {copies.length > 1 && <CopySquares copies={copies} />}
        </div>
      </div>

      {stuck && !busy && (
        <div role="alert" className="absolute left-1/2 top-1/2 z-[7] w-[min(460px,90vw)] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-[#141416]/95 p-5 text-center shadow-[0_18px_44px_rgba(0,0,0,.6)]">
          <p className="text-[16px] font-bold">This stopped playing</p>
          <p className="mt-1.5 text-[14px] text-white/70">{notice.text}</p>
          <div className="mt-4 flex justify-center gap-2.5">
            <button type="button" onClick={onRetry} className="inline-flex h-10 items-center gap-2 rounded-md bg-white px-4 text-[15px] font-bold text-black hover:bg-white/85">
              <Icon name="play" className="h-5 w-5" />Try again
            </button>
            <button type="button" onClick={() => setPanel(true)} className="h-10 rounded-md px-4 text-[15px] font-semibold text-white ring-1 ring-white/25 hover:bg-white/10">Copies</button>
          </div>
        </div>
      )}

      {/* Next episode */}
      {offerNext && (
        <div className="absolute bottom-28 right-6 z-[6] flex items-center gap-3 rounded-lg bg-[#18181a]/95 p-3 shadow-[0_18px_40px_rgba(0,0,0,.6)] motion-safe:animate-[vodfade_.4s_ease-out]">
          <div className="pr-1">
            <p className="text-[12.5px] text-white/55">Next episode</p>
            <p className="max-w-[240px] truncate text-[15px] font-bold">{next.label}</p>
          </div>
          <button type="button" onClick={() => next.onPlay()} className="inline-flex h-10 items-center gap-2 rounded-md bg-white px-4 text-[15px] font-bold text-black hover:bg-white/85">
            <Icon name="play" className="h-5 w-5" />Play{count != null ? ` in ${count}` : ''}
          </button>
          <button type="button" onClick={() => setNextOff(true)} className="h-10 rounded-md px-3 text-[14px] font-semibold text-white/70 hover:bg-white/10 hover:text-white">Watch credits</button>
        </div>
      )}

      {/* A finished switch, or nothing left to switch to */}
      {toast && !busy && (
        <p role="status" className="absolute bottom-28 left-1/2 z-[6] flex max-w-[min(560px,90vw)] -translate-x-1/2 items-center gap-2.5 rounded-xl bg-[#141416]/95 px-4 py-2.5 text-[14px] shadow-[0_10px_30px_rgba(0,0,0,.5)] motion-safe:animate-[vodfade_.3s_ease-out]">
          <Icon name="check" className="h-[18px] w-[18px] text-[#46d369]" />{toast}
        </p>
      )}

      {/* Bottom: timeline and controls */}
      <div className={`absolute inset-x-0 bottom-0 z-[5] transition-opacity duration-300 ${showControls ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/85 to-transparent" />
        <div className="relative px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6">
          <p className="mb-1 truncate text-[15px] font-bold sm:hidden">{subtitle ? `${title} · ${subtitle}` : title}</p>
          <Scrubber pos={st.pos} duration={st.duration} buffered={st.buffered} canSeek={canSeek} onSeek={(t) => player.current?.seek(t)} />
          <div className="mt-1 flex items-center gap-1">
            <button type="button" onClick={() => player.current?.toggle()} className={btn} aria-label={st.paused ? 'Play' : 'Pause'}>
              <Icon name={st.paused ? 'play' : 'pause'} />
            </button>
            {canSeek && <button type="button" onClick={() => seekBy(-10)} className={btn} aria-label="Back 10 seconds"><Icon name="back10" /></button>}
            {canSeek && <button type="button" onClick={() => seekBy(10)} className={btn} aria-label="Forward 10 seconds"><Icon name="fwd10" /></button>}
            <div className="group/vol flex items-center [@media(hover:none)]:hidden">
              <button type="button" onClick={() => setSound((s) => ({ ...s, muted: !s.muted }))} className={btn} aria-label={sound.muted ? 'Unmute' : 'Mute'}>
                <Icon name={sound.muted || sound.volume === 0 ? 'muted' : 'volume'} />
              </button>
              <input
                type="range" min={0} max={1} step={0.05}
                value={sound.muted ? 0 : sound.volume}
                onChange={(e) => setSound({ volume: Number(e.target.value), muted: Number(e.target.value) === 0 })}
                aria-label="Volume"
                className="h-1 w-0 cursor-pointer accent-white opacity-0 transition-all duration-200 focus:w-20 focus:opacity-100 group-hover/vol:w-20 group-hover/vol:opacity-100"
              />
            </div>
            <span className="ml-2 whitespace-nowrap text-[13.5px] tabular-nums text-white/75">
              {clock(st.pos)}{remaining != null && <span className="text-white/45"> / {clock(st.duration)}</span>}
            </span>
            <div className="min-w-0 flex-1 px-3 max-sm:invisible">
              <p className="truncate text-[16px] font-bold leading-tight">{subtitle || title}</p>
              {subtitle && <p className="truncate text-[13px] text-white/60">{title}</p>}
            </div>
            {next && <button type="button" onClick={() => next.onPlay()} className={btn} aria-label={`Next episode: ${next.label}`} title={`Next: ${next.label}`}><Icon name="next" /></button>}
            <button type="button" onClick={() => setPanel((p) => !p)} className={btn} aria-label="Copies and episodes" aria-expanded={panel}><Icon name="layers" /></button>
            <button type="button" onClick={toggleFull} className={btn} aria-label={full ? 'Exit full screen' : 'Full screen'}><Icon name={full ? 'exitFull' : 'full'} /></button>
          </div>
        </div>
      </div>

      <CopiesPanel
        open={panel}
        onClose={() => setPanel(false)}
        heading={subtitle ? `Copies of ${subtitle.split(' · ')[0]}` : 'Copies'}
        copies={copies}
        onPickCopy={(id) => { onPickCopy(id); setPanel(false); }}
        quality={quality}
        onVlc={onVlc}
        episodes={episodes}
      />
    </div>
  );
}
