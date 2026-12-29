import { useCallback, useEffect, useRef } from 'react';

/**
 * What happens when IPTVPlayer declares a tile dead (frozen, fatal error, ...).
 *
 * First an automatic refresh of the same channel: the manual ↻ (a fresh player and a fresh
 * backend connection), which fixes most stuck streams without swapping channels. If that
 * refresh doesn't reach playing within REFRESH_WAIT_MS, or the tile dies again before playing,
 * it escalates to Find Alternative.
 *
 * Repeat deaths (2026-11-28): a refresh that plays for a moment cleared the guard, so a tile
 * on an account that starved it (USA Reelz on an account 2/2 full with other people) was
 * refreshed 30 times in 25 minutes and never moved. Now a tile that dies MAX_DEATHS times
 * within DEATH_WINDOW_MS goes to Find Alternative even if each refresh briefly played.
 *
 * Frozen with video loaded ('local_stall') on several tiles at once is this computer, not the
 * channels (2026-12-25: three accounts froze in the same second). Those are only refreshed.
 */
const REFRESH_WAIT_MS = 12000;
export const DEATH_WINDOW_MS = 5 * 60 * 1000;
export const MAX_DEATHS = 3;
const TOGETHER_MS = 60 * 1000;

export default function useStreamDeadRecovery({ refreshStream, handleFindAlternative }) {
  // Slots auto-refreshed in the current dead-stream cycle; cleared once the slot plays
  // (`iptv:streamPlaying`, from utils/player/initHls.js).
  const refreshAttempted = useRef(new Set());
  const deaths = useRef(new Map()); // slotKey -> recent deaths, { at, local }
  const waiting = useRef(new Set()); // stops each refresh still being waited for
  useEffect(() => {
    const stops = waiting.current;
    return () => { stops.forEach((stop) => stop()); };
  }, []);

  return useCallback((stream, reason) => {
    if (!stream || !stream.id || !stream.sourceId) return;
    const slotKey = `${stream.sourceId}_${stream.id}`;
    const channelName = stream.name || stream.id;
    const startedAt = Date.now();

    const recent = (deaths.current.get(slotKey) || []).filter((d) => startedAt - d.at < DEATH_WINDOW_MS);
    const death = { at: startedAt, local: reason === 'local_stall' };
    recent.push(death);
    deaths.current.set(slotKey, recent);
    // Looked at afresh each time: the first tile of a group dies before the others show it was one.
    const ownFault = (d) => !d.local || ![...deaths.current].some(([slot, list]) => slot !== slotKey
      && list.some((o) => o.local && Math.abs(o.at - d.at) < TOGETHER_MS));
    if (recent.filter(ownFault).length >= MAX_DEATHS) {
      deaths.current.delete(slotKey);
      refreshAttempted.current.delete(slotKey);
      console.warn(`[multiview][recovery] ${channelName}: died ${recent.length} times in ${DEATH_WINDOW_MS / 60000} min — escalating to find-alternative`);
      handleFindAlternative(stream, true);
      return;
    }

    if (refreshAttempted.current.has(slotKey) && ownFault(death)) {
      // Refresh was already tried and it ALSO failed. Escalate.
      refreshAttempted.current.delete(slotKey);
      console.warn(`[multiview][recovery] ${channelName}: auto-refresh already failed this cycle — escalating to find-alternative`);
      handleFindAlternative(stream, true);
      return;
    }

    refreshAttempted.current.add(slotKey);
    console.info(`[multiview][recovery] ${channelName}: stream declared dead — triggering auto-refresh (slot=${slotKey})`);
    refreshStream(stream.id, stream.sourceId);

    let timeoutId = null;
    const stopWaiting = () => {
      window.removeEventListener('iptv:streamPlaying', onPlay);
      clearTimeout(timeoutId);
      waiting.current.delete(stopWaiting);
    };
    const onPlay = (e) => {
      const d = e.detail || {};
      if (d.sourceId === stream.sourceId && d.channelId === stream.id) {
        console.info(`[multiview][recovery] ${channelName}: auto-refresh succeeded after ${Date.now() - startedAt}ms ✓`);
        stopWaiting();
        refreshAttempted.current.delete(slotKey);
      }
    };
    window.addEventListener('iptv:streamPlaying', onPlay);
    waiting.current.add(stopWaiting);
    timeoutId = setTimeout(() => {
      stopWaiting();
      if (refreshAttempted.current.has(slotKey) && ownFault(death)) {
        console.warn(`[multiview][recovery] ${channelName}: auto-refresh did NOT confirm playback within ${Date.now() - startedAt}ms — escalating to find-alternative`);
        refreshAttempted.current.delete(slotKey);
        // handleFindAlternative has its own chain-breaker, so this can't run away.
        // If this refresh is only slow and plays during the search, it stays.
        handleFindAlternative(stream, true, { unlessPlaying: true });
      }
    }, REFRESH_WAIT_MS);
  }, [refreshStream, handleFindAlternative]);
}
