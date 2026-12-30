import { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../../utils/apiClient';
import { keep, last } from '../../utils/lastSeen';

/** Reads a path now and every `ms`, only while the page is looked at. What was read last shows at once. */
function useReading(path, ms, on = true) {
  const key = `dashboard${path}`;
  const [data, setData] = useState(() => last(key));
  const [error, setError] = useState(null);
  const read = useRef(() => {});
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    let timer = null;
    let asking = false;
    const ask = async () => {
      clearTimeout(timer);
      if (asking || document.hidden) return;
      asking = true;
      try {
        const { data: d } = await apiClient.get(`/dashboard${path}`);
        if (live) { setData(keep(key, d)); setError(null); }
      } catch (e) { if (live) setError(e.response?.data?.error || e.message); }
      asking = false;
      if (live && ms) timer = setTimeout(ask, ms);
    };
    read.current = ask;
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', ask); };
  }, [path, key, ms, on]);
  return { data, error, retry: useCallback(() => read.current(), []) };
}

export const useDashboard = () => ({ ...useReading('', 60e3), now: useReading('/now', 5e3).data });
export const useAccounts = (on = true) => useReading('/accounts', 0, on);
