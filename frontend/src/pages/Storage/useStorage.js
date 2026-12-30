import { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../../utils/apiClient';
import uiPrefsService from '../../services/uiPrefsService';
import { keep, last } from '../../utils/lastSeen';

const errorText = (e) => e.response?.data?.error || e.message;

/** What is stored, and cleaning up. */
export default function useStorage() {
  const [data, setData] = useState(() => last('storage'));
  const [error, setError] = useState(null);
  const [job, setJob] = useState(null); // { done, total }, then { freed, busy } or { error }
  const on = useRef(true);
  const again = useRef(null);
  useEffect(() => { on.current = true; return () => { on.current = false; clearTimeout(again.current); }; }, []);

  const load = useCallback(async () => {
    try {
      const { data: d } = await apiClient.get('/storage');
      if (!on.current) return null;
      setData(keep('storage', d)); setError(null);
      clearTimeout(again.current);
      if (d.counting) again.current = setTimeout(load, 2000); // these are from last time
      return d;
    } catch (e) { if (on.current) setError(errorText(e)); return null; }
  }, []);

  const follow = useCallback(async () => {
    while (on.current) {
      try {
        const { data: d } = await apiClient.get('/storage/clean'); // eslint-disable-line no-await-in-loop
        if (!on.current) return;
        setJob(d.job);
        if (!d.job || d.job.ended) { load(); return; }
      } catch (e) { if (on.current) setJob({ ended: true, error: errorText(e) }); return; }
      await new Promise((r) => { setTimeout(r, 700); }); // eslint-disable-line no-await-in-loop
    }
  }, [load]);

  // Someone may have left the page while it was cleaning up.
  useEffect(() => { load().then((d) => { if (d?.clean.job && !d.clean.job.ended) follow(); }); }, [load, follow]);

  const clean = async () => {
    setJob({ done: 0, total: 0 });
    try { await apiClient.post('/storage/clean'); follow(); } catch (e) { setJob({ ended: true, error: errorText(e) }); }
  };
  const setAuto = async (auto) => {
    const show = (value) => setData((d) => keep('storage', { ...d, clean: { ...d.clean, auto: value } }));
    show(auto);
    try { await apiClient.put('/storage/auto', { on: auto }); return true; } catch { show(!auto); return false; }
  };
  return { data, error, job, load, clean, setAuto };
}

/** A choice saved to the login, with a copy here so the page opens in it at once. */
export function useChoice(name) {
  const key = `storage.${name}`;
  const [id, setId] = useState(() => { try { return localStorage.getItem(key); } catch { return null; } });
  const hold = useCallback((value) => { setId(value); try { localStorage.setItem(key, value); } catch { /* private mode */ } }, [key]);
  const chosen = useRef(false);
  useEffect(() => {
    let live = true;
    uiPrefsService.get(key).then((v) => { if (live && !chosen.current && typeof v === 'string') hold(v); }).catch(() => { /* offline: the copy here */ });
    return () => { live = false; };
  }, [key, hold]);
  const choose = (value) => { chosen.current = true; hold(value); uiPrefsService.set(key, value).catch(() => { /* kept here at least */ }); };
  return [id, choose];
}
