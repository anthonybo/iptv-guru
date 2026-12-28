import { useEffect, useRef } from 'react';
import { slotOf } from './useTileSwap';

const FIRST_RETRY_MS = 60000;
const MAX_RETRY_MS = 5 * 60000;
const FORGET_MS = 15 * 60000;

/**
 * Tries a dead tile again later. A tile whose search failed used to stay dead for good, even when
 * the cause was a short provider outage or a server restart. A retry is dropped when the tile has
 * been closed or replaced, or plays again by itself.
 */
export default function useTileRetry(tileNow) {
  const timers = useRef(new Map()); // slot -> timer
  const failures = useRef(new Map()); // slot -> { count, at }
  const playedAt = useRef(new Map()); // slot -> last time it started playing

  useEffect(() => {
    const pending = timers.current;
    const onPlaying = ({ detail: d }) => {
      if (!d) return;
      const slot = slotOf({ id: d.channelId, sourceId: d.sourceId });
      playedAt.current.set(slot, Date.now());
      clearTimeout(pending.get(slot));
      pending.delete(slot);
    };
    window.addEventListener('iptv:streamPlaying', onPlaying);
    return () => {
      window.removeEventListener('iptv:streamPlaying', onPlaying);
      pending.forEach((t) => clearTimeout(t));
      pending.clear();
    };
  }, []);

  const later = (stream, ms, run) => {
    const slot = slotOf(stream);
    clearTimeout(timers.current.get(slot));
    timers.current.set(slot, setTimeout(() => {
      timers.current.delete(slot);
      const tile = tileNow(stream);
      if (tile) run(tile);
    }, ms));
  };

  /** After a failed search: 1 minute, then 2, 4, and every 5. Returns the wait in minutes. */
  const afterFailure = (stream, run) => {
    const slot = slotOf(stream);
    const last = failures.current.get(slot);
    const count = last && Date.now() - last.at < FORGET_MS ? last.count + 1 : 1;
    failures.current.set(slot, { count, at: Date.now() });
    const ms = Math.min(FIRST_RETRY_MS * 2 ** (count - 1), MAX_RETRY_MS);
    later(stream, ms, run);
    return ms / 60000;
  };

  const playedSince = (stream, since) => (playedAt.current.get(slotOf(stream)) || 0) >= since;
  return { later, afterFailure, playedSince };
}
