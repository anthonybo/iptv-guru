import { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../../utils/apiClient';
import { showToast } from '../../components/Toast';
import { errorText } from '../TvLists/api';
import { keep, last } from '../../utils/lastSeen';

const BUSY_MS = 4000;
const IDLE_MS = 60000;
const at = (id = '') => `/epg-sources${id && `/${id}`}`;

export const checkGuide = (url, signal) => apiClient.post(at('check'), { url }, { signal, timeout: 120000 }).then((r) => r.data);

/** Your guides, those on offer and the sync's state, asked again while something is being updated. */
export function useGuides() {
  const [data, setData] = useState(() => last('guides')); // { sources, options, sync }
  const [error, setError] = useState(null);
  const [asked, setAsked] = useState(0); // an update was just asked for: look sooner
  const newest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++newest.current;
    try {
      const { data: d } = await apiClient.get(at());
      if (mine === newest.current) { setData(keep('guides', d)); setError(null); }
    } catch (e) { if (mine === newest.current) setError(errorText(e)); }
  }, []);

  const busy = Boolean(data?.sync?.running) || Date.now() - asked < 20000;
  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, busy ? BUSY_MS : IDLE_MS);
    return () => clearInterval(timer);
  }, [load, busy]);
  useEffect(() => () => { newest.current = -1e9; }, []);

  /** Does one thing, then shows how things are. `now` changes the page at once. */
  const act = useCallback(async (request, { done, now } = {}) => {
    if (now) { newest.current += 1; setData((d) => d && now(d)); }
    let out = null;
    try { out = (await request()).data; setAsked(Date.now()); if (done) showToast(done); } catch (e) { showToast(errorText(e), 'error'); }
    await load();
    return out;
  }, [load]);

  const patch = (id, changes) => (d) => ({ ...d, sources: d.sources.map((s) => (s.id === id ? { ...s, ...changes } : s)) });
  return {
    data, error, load,
    add: (url, title, name) => act(() => apiClient.post(at(), { url, name }), { done: `${title} added` }),
    turn: (g, on) => act(() => apiClient.patch(at(g.id), { enabled: on }), { now: patch(g.id, { enabled: on, off: !on }) }),
    rename: (g, name) => act(() => apiClient.patch(at(g.id), { name }), { now: patch(g.id, { title: name }) }),
    remove: (g) => act(() => apiClient.delete(at(g.id)), { done: `${g.title} removed`, now: (d) => ({ ...d, sources: d.sources.filter((s) => s.id !== g.id) }) }),
    update: (id) => act(() => apiClient.post(at(`${id || 'all'}/refresh`))),
  };
}
