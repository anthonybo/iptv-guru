import { useEffect, useState } from 'react';
import sourceStatsService from '../../../services/sourceStatsService';

/**
 * Content counts per account (channels, HD, 4K, movies, shows) and Top
 * accounts scores, by account id. Only fetched when `enabled` (the map view).
 * Counts fill in on the server in the background, so it asks again every
 * minute while any account is still uncounted, and every two while movies and
 * shows are still being counted.
 */
export default function useSourceStats(enabled) {
  const [byId, setById] = useState(null);
  const [pending, setPending] = useState(0);
  const [vodPending, setVodPending] = useState(0);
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
        // Movies and shows of working accounts are counted one a minute (vodCounts.js); false = waiting, null = never.
        const vodLeft = stats.filter((s) => s.vodCounted === false).length;
        setPending(left);
        setVodPending(vodLeft);
        if (left || vodLeft) timer = setTimeout(load, (left ? 1 : 2) * 60 * 1000);
      } catch (e) {
        if (alive && e?.name !== 'CanceledError') setById((v) => v || {});
      }
    };
    load();
    return () => { alive = false; ac.abort(); clearTimeout(timer); };
  }, [enabled]);
  return { byId, pending, vodPending };
}
