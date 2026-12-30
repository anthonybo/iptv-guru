import { useCallback, useEffect, useRef, useState } from 'react';
import { showToast } from '../../components/Toast';
import api, { errorText } from './api';
import { keep, last } from '../../utils/lastSeen';

const LAST_KEY = 'tvLists.open';
const remembered = () => { try { return Number(localStorage.getItem(LAST_KEY)) || null; } catch { return null; } };

/**
 * The lists, the open one's channels, and changes to them. A change shows at once and is then saved;
 * when it can't be saved, the page goes back to what the server has.
 */
export function useTvLists() {
  const [state, setState] = useState(() => last('tvLists') || { lists: null, addresses: [], oldLogin: false, error: null });
  const [openId, setOpenId] = useState(remembered);
  const [channels, setChannels] = useState(() => last(`tvList:${openId}`));
  const [available, setAvailable] = useState(() => last(`tvAvailable:${openId}`));
  const [problem, setProblem] = useState(null);
  const open = useRef(openId); // which list an answer may still be shown for
  const saving = useRef(0);
  const queue = useRef(Promise.resolve()); // changes are saved in the order they were made
  const latest = useRef(null);
  const again = useRef(null);
  const show = useCallback((rows) => { latest.current = rows; setChannels(rows); }, []);

  const loadLists = useCallback(async (wanted) => {
    try {
      const r = await api.lists();
      setState(keep('tvLists', { ...r, error: null }));
      setOpenId((id) => { const want = wanted ?? id; return r.lists.some((l) => l.id === want) ? want : r.lists[0]?.id ?? null; });
    } catch (e) { setState((s) => ({ ...s, error: errorText(e) })); }
  }, []);
  useEffect(() => { loadLists(); }, [loadLists]);

  const refresh = useCallback(async (id) => {
    try {
      const r = await api.open(id);
      if (open.current !== id || saving.current) return; // another list, or a newer change on its way
      show(keep(`tvList:${id}`, r.channels));
      setProblem(null);
      setState((s) => ({ ...s, lists: s.lists?.map((l) => (l.id === id ? { ...l, ...r.list, channel_count: r.channels.length } : l)) }));
    } catch (e) { if (open.current === id) setProblem(errorText(e)); }
  }, [show]);
  // { rows, late, error }: the channels come first; what is on now may still be on its way (late).
  const loadAvailable = useCallback(async (id, tries = 0) => {
    clearTimeout(again.current);
    if (!tries) setAvailable((a) => (a?.error ? null : a));
    try {
      const r = await api.available(id);
      if (open.current !== id) return;
      setAvailable(keep(`tvAvailable:${id}`, { rows: r.channels, late: !!r.late }));
      if (r.late && tries < 6) again.current = setTimeout(() => loadAvailable(id, tries + 1), 5000);
    } catch (e) { if (open.current === id) setAvailable((a) => a || { rows: [], error: errorText(e) }); }
  }, []);
  useEffect(() => () => { open.current = null; clearTimeout(again.current); }, []);

  useEffect(() => {
    open.current = openId;
    show(last(`tvList:${openId}`));
    setAvailable(last(`tvAvailable:${openId}`));
    setProblem(null);
    if (!openId) return;
    try { localStorage.setItem(LAST_KEY, String(openId)); } catch { /* storage blocked */ }
    refresh(openId);
    loadAvailable(openId);
  }, [openId, refresh, loadAvailable, show]);

  /** `preview` changes what is on screen now; `save(listId, now, before)` sends it. */
  const change = useCallback(async (save, preview) => {
    const id = open.current;
    const before = latest.current;
    const now = preview && before ? preview(before) : before;
    if (preview && now === before) return null;
    if (now !== before) show(now);
    saving.current += 1;
    let out = null;
    const turn = queue.current.then(() => save(id, now, before));
    queue.current = turn.catch(() => {});
    try { out = await turn; } catch (e) { showToast(`Not saved: ${errorText(e)}`, 'error'); }
    saving.current -= 1;
    await refresh(id);
    return out;
  }, [refresh, show]);

  const list = state.lists?.find((l) => l.id === openId) || null;
  return { ...state, list, openId, setOpenId, channels, available, problem, change, loadLists, loadAvailable, retry: () => (state.lists && openId ? refresh(openId) : loadLists()) };
}
