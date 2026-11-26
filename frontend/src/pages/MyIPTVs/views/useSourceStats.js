import { useEffect, useState } from 'react';
import sourceStatsService from '../../../services/sourceStatsService';

/**
 * Content counts per account (channels, HD, 4K, movies, shows) and Top
 * accounts scores, by account id. Only fetched when `enabled` (the map view).
 * Counts fill in on the server in the background, so it asks again every
 * minute while any account is still uncounted.
 */
export default function useSourceStats(enabled) {
  const [byId, setById] = useState(null);
  const [pending, setPending] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    let timer = null;
    const ac = new AbortController();
    const load = async () => {
      try {
        const { stats } = await sourceStatsService.get({ signal: ac.signal });
        if (!alive) return;
        setById(Object.fromEntries(stats.map((s) => [s.id, s])));
        const left = stats.filter((s) => !s.counted).length;
        setPending(left);
        if (left) timer = setTimeout(load, 60 * 1000);
      } catch (e) {
        if (alive && e?.name !== 'CanceledError') setById((v) => v || {});
      }
    };
    load();
    return () => { alive = false; ac.abort(); clearTimeout(timer); };
  }, [enabled]);
  return { byId, pending };
}
