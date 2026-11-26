import { useCallback, useEffect, useState } from 'react';
import { auth, REFRESH_MS } from './watchUtils';

/** The guide lineup for the strip (refreshed every few minutes) and a clock ticking every 30 s. */
export default function useLineup() {
  const [lineup, setLineup] = useState(null);          // { channels, programs, guideUpdatedAt }
  const [lineupError, setLineupError] = useState(null);
  const [now, setNow] = useState(Date.now());

  const loadLineup = useCallback(async () => {
    try {
      const resp = await fetch('/api/guide/lineup?hours=3', auth());
      const body = await resp.json();
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      setLineup({ channels: body.channels || [], programs: body.programs || {}, guideUpdatedAt: body.guideUpdatedAt });
      setLineupError(null);
    } catch (err) {
      setLineupError(err.message);
    }
  }, []);
  useEffect(() => {
    loadLineup();
    const r = setInterval(() => { if (!document.hidden) loadLineup(); }, REFRESH_MS);
    const c = setInterval(() => setNow(Date.now()), 30000);
    return () => { clearInterval(r); clearInterval(c); };
  }, [loadLineup]);

  return { lineup, lineupError, now, loadLineup };
}
