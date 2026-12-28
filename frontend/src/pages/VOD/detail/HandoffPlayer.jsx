import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import StreamPlayer from './StreamPlayer';

/**
 * Seamless copy switch (2026-11-26). When the source changes mid-playback (a
 * copy stalls, or you pick another), the current copy keeps playing while the
 * next loads hidden and muted at the same spot; they swap once the new one is
 * actually playing. HANDOFF_MAX_MS caps the wait: if the next copy never
 * starts, it is shown anyway (with its own error).
 *
 * Both players are siblings under one parent, each keyed by its own id, so the
 * hidden one is the same <video> after it takes over. (The first version kept
 * it in a wrapper of its own, so React mounted a new <video> on the swap: a
 * black restart and a second connection to the provider. Review, 2026-11-26.)
 *
 * restartKey: changes when the page asks to play again from startAt (Play from
 * start, Resume) while the same copy is on screen; the copy restarts there.
 * progressKey: what the player is playing (title or episode). Each player keeps
 * the key it started with and reports it with its progress, so a player still
 * on screen during a switch can't save its position under the next episode.
 */
// 40 s (was 8, 2026-12-23): copies take 10-17 s to start, so at 8 s the one still playing was
// taken off screen for one that wasn't ready. A next copy that never starts reports itself stuck.
const HANDOFF_MAX_MS = 40000;

let nextId = 1;
const player = (src, startAt, restartKey, progressKey) => ({ id: nextId++, src, startAt, restartKey, progressKey });

// ref: commands (play, pause, seek...) go to the copy on screen. onSwitching(true) while the next
// copy loads behind it; onState comes from the copy on screen only.
const HandoffPlayer = forwardRef(({ src, startAt = 0, restartKey = 0, progressKey = null, onProgress, onHeightChange, onStuck, muted = false, onSwitching, onState, ...rest }, ref) => {
  const [shown, setShown] = useState(() => player(src, startAt, restartKey, progressKey));
  const [pending, setPending] = useState(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    const cur = shownRef.current;
    if (src === cur.src) {
      setPending(null); // back to the copy on screen: drop one still loading
      if (restartKey !== cur.restartKey) setShown(player(src, startAt, restartKey, progressKey));
      return undefined;
    }
    if (!cur.src) { setShown(player(src, startAt, restartKey, progressKey)); setPending(null); return undefined; }
    const next = player(src, startAt, restartKey, progressKey);
    setPending(next);
    const t = setTimeout(() => { setShown(next); setPending(null); }, HANDOFF_MAX_MS);
    return () => clearTimeout(t);
    // startAt and progressKey travel with the src (or restart) they belong to
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, restartKey]);

  const refs = useRef(new Map()); // player id -> its StreamPlayer
  useImperativeHandle(ref, () => {
    const cur = () => refs.current.get(shownRef.current.id);
    return {
      play: () => cur()?.play(), pause: () => cur()?.pause(), toggle: () => cur()?.toggle(),
      seek: (t) => cur()?.seek(t), canSeek: () => !!cur()?.canSeek(),
    };
  }, []);
  const switching = !!pending;
  useEffect(() => { onSwitching?.(switching); }, [switching]); // eslint-disable-line react-hooks/exhaustive-deps

  const promote = (id) => setPending((p) => { if (p && p.id === id) { setShown(p); return null; } return p; });

  const players = pending ? [shown, pending] : [shown];
  return (
    <div className={rest.chrome === 'none' ? 'relative h-full' : 'relative'}>
      {players.map((p) => {
        const onScreen = p.id === shown.id;
        return (
          <div key={p.id} className={`${rest.chrome === 'none' ? 'h-full' : ''} ${onScreen ? '' : 'pointer-events-none absolute inset-x-0 top-0 opacity-0'}`} aria-hidden={onScreen ? undefined : true}>
            <StreamPlayer
              {...rest}
              ref={(r) => { if (r) refs.current.set(p.id, r); else refs.current.delete(p.id); }}
              onState={onScreen ? onState : undefined}
              src={p.src}
              startAt={p.startAt}
              muted={onScreen ? muted : true}
              onProgress={onScreen && onProgress ? (pos, dur, force) => onProgress(pos, dur, force, p.progressKey) : undefined}
              onHeightChange={onScreen ? onHeightChange : undefined}
              // While a copy is loading behind, the one on screen doesn't report stalls (a switch is under way).
              onStuck={onScreen && pending ? undefined : onStuck}
              onReady={onScreen ? undefined : () => promote(p.id)}
            />
          </div>
        );
      })}
    </div>
  );
});
HandoffPlayer.displayName = 'HandoffPlayer';
export default HandoffPlayer;
