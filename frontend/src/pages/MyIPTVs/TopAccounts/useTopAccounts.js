import { useCallback, useEffect, useRef, useState } from 'react';
import topAccountsService from '../../../services/topAccountsService';

const TESTS_KEY = 'myiptv:test-results:v1';
const MOVED_KEY = 'myiptv:tests-on-server:v1';
const N_KEY = 'myiptv:top-accounts-n:v1';

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

/**
 * Stream tests used to be kept only in this browser. Send them to the server
 * once, so the ranking can use the 350-odd accounts already tested.
 */
export async function moveBrowserTestsOnce() {
  if (read(MOVED_KEY)) return 0;
  let stored = {};
  try { stored = JSON.parse(read(TESTS_KEY) || '{}') || {}; } catch { stored = {}; }
  const tests = Object.fromEntries(Object.entries(stored).filter(([, r]) => r && r.tested > 0 && r.status !== 'testing'));
  const { saved } = await topAccountsService.saveTests(tests, 'browser');
  write(MOVED_KEY, String(Date.now()));
  return saved;
}

/**
 * The ranking for the dock. Re-asks when `changeKey` changes (a test finished,
 * an account was added), at most once per `settleMs`.
 */
export default function useTopAccounts(changeKey, { settleMs = 1500 } = {}) {
  const [n, setNState] = useState(() => { const v = Number(read(N_KEY)); return v >= 5 && v <= 50 ? v : 5; });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [ready, setReady] = useState(false);
  const abortRef = useRef(null);

  const load = useCallback(async (count) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const d = await topAccountsService.get({ n: count }, { signal: ac.signal });
      if (!ac.signal.aborted) { setData(d); setError(null); }
    } catch (e) {
      if (e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED') return;
      setError(e?.response?.data?.message || e?.message || 'Could not rank accounts');
    }
  }, []);

  // First: move the browser's tests to the server (once), then rank.
  useEffect(() => {
    let alive = true;
    moveBrowserTestsOnce().catch(() => {}).finally(() => { if (alive) setReady(true); });
    return () => { alive = false; abortRef.current?.abort(); };
  }, []);

  // Asked for straight away on first load and when the count changes...
  useEffect(() => {
    if (ready) load(n);
  }, [ready, n, load]);

  // ...but a burst of finished tests settles first, so a Test all doesn't re-rank 300 times.
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) { firstKey.current = false; return undefined; }
    if (!ready) return undefined;
    const t = setTimeout(() => load(n), settleMs);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changeKey]);

  // While the server is testing would-be top accounts, ask again every few
  // seconds so each verified account shows up as it lands.
  useEffect(() => {
    if (!data?.verifying?.running) return undefined;
    const t = setTimeout(() => load(n), 3000);
    return () => clearTimeout(t);
  }, [data, n, load]);

  const setN = (v) => { write(N_KEY, String(v)); setNState(v); };
  return { data, error, n, setN, reload: () => load(n) };
}
