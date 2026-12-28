import { useEffect, useRef } from 'react';

/**
 * Coming back to the wall after the tab was hidden: refresh the tiles that are stuck.
 *
 * A hidden tab can lose a stream and come back to a frozen frame with nothing to recover from.
 * Every tile used to be refreshed for that, but most keep playing while hidden, so each return
 * interrupted good pictures (2026-12-25: five times in one evening). Now a tile is refreshed
 * only if its picture hasn't moved CHECK_MS after the return. A tile is found by its
 * `data-tile` attribute (components/MultiView/StreamCell.js).
 */
export const HIDDEN_MS = 30000;
export const CHECK_MS = 4000;
const MOVED_S = 0.3;
const STAGGER_MS = 300; // not all players and backend connections at once

export const tileId = (s) => `${s.sourceId}_${s.id}`;
const videoOf = (s) => [...document.querySelectorAll('[data-tile]')]
  .find((el) => el.dataset.tile === tileId(s))?.querySelector('video') || null;

export default function useReturnRefresh(streams, refreshStream) {
  const latest = useRef({ streams, refreshStream });
  latest.current = { streams, refreshStream };

  useEffect(() => {
    let hiddenAt = 0;
    let timers = [];
    const clear = () => { timers.forEach(clearTimeout); timers = []; };

    const onChange = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        clear();
        return;
      }
      const hiddenMs = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      const tiles = latest.current.streams || [];
      if (hiddenMs < HIDDEN_MS || tiles.length === 0) return;

      const before = new Map(tiles.map((s) => {
        const video = videoOf(s);
        return [tileId(s), { video, time: video?.currentTime ?? 0 }];
      }));
      timers.push(setTimeout(() => {
        const stuck = (latest.current.streams || []).filter((s) => {
          const was = before.get(tileId(s));
          if (!was) return false; // added since
          const video = videoOf(s);
          // A new player since then is already recovering.
          return !video || (video === was.video && Math.abs(video.currentTime - was.time) < MOVED_S);
        });
        console.info(`[multiview][visibility] back after ${Math.round(hiddenMs / 1000)}s: ${stuck.length} of ${tiles.length} tiles stuck${stuck.length ? `, refreshing ${stuck.map((s) => s.name).join(', ')}` : ''}`);
        stuck.forEach((s, i) => timers.push(setTimeout(() => latest.current.refreshStream(s.id, s.sourceId), i * STAGGER_MS)));
      }, CHECK_MS));
    };
    document.addEventListener('visibilitychange', onChange);
    return () => { document.removeEventListener('visibilitychange', onChange); clear(); };
  }, []);
}
