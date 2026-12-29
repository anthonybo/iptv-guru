import { useCallback, useEffect, useRef } from 'react';
import { addToMultiview, removeFromMultiview, updateMutedState } from '../../utils/multiviewManager';

export const slotOf = (s) => `${s.sourceId}_${s.id}`;
const CLAIM_MS = 15000; // until the wall has reloaded with the new tile

/**
 * Put another channel in a tile's place, on the server and on screen.
 *
 * The new one is added before the old one goes, so a failed add leaves the tile rather than a
 * hole. Tiles often die together and search at the same time, so a copy being added is claimed:
 * two tiles picking the same one became a single tile.
 */
export default function useTileSwap({ streams, setStreams, setStreamQualities, mutedStreams }) {
  // Searches take a while; look at the wall as it is now, not as it was when they started.
  const wall = useRef(streams);
  wall.current = streams;
  const muted = useRef(mutedStreams);
  muted.current = mutedStreams;
  const claims = useRef(new Map()); // slot -> account

  // Once the page is left no tile is wanted any more, so a search still running can't swap a saved one.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; };
  }, []);

  const tileNow = useCallback((stream) => (gone.current ? undefined
    : (wall.current || []).find((s) => slotOf(s) === slotOf(stream))), []);

  /** Accounts in use by the other tiles, or about to be. */
  const busyAccounts = useCallback((stream) => [
    ...(wall.current || []).filter((s) => slotOf(s) !== slotOf(stream)).map((s) => s.sourceId),
    ...claims.current.values()
  ].filter(Boolean), []);

  const isTaken = useCallback((channel) => {
    const slot = slotOf({ id: channel.id, sourceId: channel.sourceId || channel.source_id });
    return claims.current.has(slot) || (wall.current || []).some((s) => slotOf(s) === slot);
  }, []);

  const swapStream = async (deadStream, newChannel) => {
    if (isTaken(newChannel)) return false;
    const newSourceId = newChannel.sourceId || newChannel.source_id;
    const claim = slotOf({ id: newChannel.id, sourceId: newSourceId });
    claims.current.set(claim, newSourceId);
    // Keep the tile's sound as it is now; a new tile starts muted otherwise.
    const current = tileNow(deadStream) || deadStream;
    const wasMuted = muted.current ? muted.current.has(`${slotOf(current)}_${current._refreshKey || ''}`) : true;
    // The search result doesn't say which game or channel the tile was picked for. Without it the
    // next search from this tile drifts to something else, so carry it over.
    const enriched = {
      ...newChannel,
      espnEventId: newChannel.espnEventId ?? deadStream.espnEventId ?? null,
      espnEventName: newChannel.espnEventName ?? deadStream.espnEventName ?? null,
      searchQuery: newChannel.searchQuery ?? deadStream.searchQuery ?? null
    };
    const added = await addToMultiview(enriched);
    if (!added) {
      claims.current.delete(claim);
      return false;
    }
    setTimeout(() => claims.current.delete(claim), CLAIM_MS);
    // Before the wall reloads from the server, or the new tile comes back muted.
    if (enriched.id && newSourceId) {
      try {
        await updateMutedState(enriched.id, newSourceId, wasMuted);
      } catch (e) {
        console.warn('[Find Alternative] Failed to carry over mute state', e);
      }
    }
    if (await removeFromMultiview(deadStream.id, deadStream.sourceId)) {
      setStreams((prev) => prev.filter((s) => slotOf(s) !== slotOf(deadStream)));
      setStreamQualities((prev) => {
        const { [slotOf(deadStream)]: _removed, ...rest } = prev;
        return rest;
      });
    }
    return true;
  };

  return { swapStream, tileNow, busyAccounts, isTaken };
}
