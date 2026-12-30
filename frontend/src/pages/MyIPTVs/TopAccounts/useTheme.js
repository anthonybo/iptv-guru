import { useEffect, useState } from 'react';
import uiPrefsService from '../../../services/uiPrefsService';
import { DEFAULT_THEME, themeById } from './themes';

const KEY = 'topAccounts.theme';
// A local copy only so the drawer opens in the right theme at once; the login's saved choice wins.
const CACHE = 'topAccountsTheme';

const cached = () => {
  try { return localStorage.getItem(CACHE) || DEFAULT_THEME; } catch (_) { return DEFAULT_THEME; }
};

/** The drawer's theme, saved to the login (2026-12-11) so it follows the account, not the browser. */
export default function useTheme() {
  const [id, setId] = useState(() => themeById(cached()).id);

  useEffect(() => {
    let live = true;
    uiPrefsService.get(KEY)
      .then((v) => {
        if (!live) return undefined;
        if (typeof v !== 'string') { // chosen before choices were saved to the login
          const here = localStorage.getItem(CACHE);
          return here ? uiPrefsService.set(KEY, here) : undefined;
        }
        const t = themeById(v).id;
        setId(t);
        try { localStorage.setItem(CACHE, t); } catch (_) { /* private mode */ }
        return undefined;
      })
      .catch(() => { /* not saved yet, or offline: keep the local copy */ });
    return () => { live = false; };
  }, []);

  const choose = (next) => {
    const t = themeById(next).id;
    setId(t);
    try { localStorage.setItem(CACHE, t); } catch (_) { /* private mode */ }
    uiPrefsService.set(KEY, t).catch((e) => console.warn(`[TopAccounts] saving theme: ${e.message}`));
  };

  return [id, choose];
}
