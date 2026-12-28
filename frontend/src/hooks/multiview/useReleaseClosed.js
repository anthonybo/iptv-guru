import { useEffect, useRef } from 'react';
import { slotOf } from './useTileSwap';

/**
 * Tells the server when a tile is closed or replaced, so it lets go of the account in seconds
 * instead of after its 90 s idle limit. Many accounts allow one stream at a time.
 */
export default function useReleaseClosed(streams, sessionId) {
  const before = useRef([]);
  useEffect(() => {
    const now = new Set(streams.map(slotOf));
    const closed = before.current.filter((s) => s.sourceId && !now.has(slotOf(s)));
    before.current = streams;
    const token = localStorage.getItem('auth_token') || sessionStorage.getItem('token') || localStorage.getItem('token');
    if (!sessionId || !token) return;
    closed.forEach((s) => {
      fetch(`/api/stream/hls/${sessionId}/${encodeURIComponent(s.id)}/release?source_id=${s.sourceId}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }
      }).catch(() => {}); // the idle limit still ends it
    });
  }, [streams, sessionId]);
}
