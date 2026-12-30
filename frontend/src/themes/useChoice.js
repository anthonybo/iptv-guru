import { useCallback, useEffect, useRef, useState } from 'react';
import uiPrefsService from '../services/uiPrefsService';

/** A choice saved to the login, with a copy here so the page opens in it at once. */
export default function useChoice(key) {
  const [id, setId] = useState(() => { try { return localStorage.getItem(key); } catch { return null; } });
  const hold = useCallback((value) => { setId(value); try { localStorage.setItem(key, value); } catch { /* private mode */ } }, [key]);
  const chosen = useRef(false);
  useEffect(() => {
    let live = true;
    uiPrefsService.get(key).then((v) => {
      if (!live || chosen.current) return undefined;
      if (typeof v === 'string') return hold(v);
      const here = localStorage.getItem(key); // chosen before choices were saved to the login
      return here ? uiPrefsService.set(key, here) : undefined;
    }).catch(() => { /* offline: the copy here */ });
    return () => { live = false; };
  }, [key, hold]);
  const choose = (value) => { chosen.current = true; hold(value); uiPrefsService.set(key, value).catch(() => { /* kept here at least */ }); };
  return [id, choose];
}
