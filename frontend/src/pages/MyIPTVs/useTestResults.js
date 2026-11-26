import { useCallback, useEffect, useRef, useState } from 'react';
import topAccountsService from '../../services/topAccountsService';

// Key includes a version so we can change the shape later without stale data
// tripping consumers. Per-browser scope is fine — tests are transient enough
// that syncing them across devices would be overkill.
const STORAGE_KEY = 'myiptv:test-results:v1';

const readStorage = () => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    // A test in flight when the page went away has no verdict coming: the
    // request died with the page. Saved as 'testing', the row spun forever
    // (2026-11-25: two accounts showed "Testing…" for hours after a reload).
    for (const id of Object.keys(parsed)) {
      if (parsed[id]?.status === 'testing') delete parsed[id];
    }
    return parsed;
  } catch {
    return {};
  }
};

const writeStorage = (value) => {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Quota exceeded or storage blocked — silently degrade to in-memory only.
  }
};

const EVENT = 'myiptv:test-results-added';

/**
 * Add results from outside the page (Bulk Add's account check). Written to
 * storage so they show the next time the list loads, and announced so a list
 * already open picks them up now.
 */
export const storeTestResults = (added, origin = null) => {
  if (!added || !Object.keys(added).length) return;
  writeStorage({ ...readStorage(), ...added });
  try { window.dispatchEvent(new CustomEvent(EVENT, { detail: added })); } catch { /* no window */ }
  // Kept on the server too, so Top accounts ranks on them.
  if (origin) topAccountsService.saveTests(added, origin).catch(() => { /* the browser copy still shows */ });
};

export const useTestResults = () => {
  const [results, setResults] = useState(() => readStorage());
  const writeTimerRef = useRef(null);

  useEffect(() => {
    const onAdded = (e) => setResults((prev) => ({ ...prev, ...(e.detail || {}) }));
    window.addEventListener(EVENT, onAdded);
    return () => window.removeEventListener(EVENT, onAdded);
  }, []);

  // Debounce writes so a flurry of updates (e.g. a 10-account "Test all"
  // flipping rows from 'testing' → 'passed' in quick succession) coalesce
  // into one localStorage write.
  useEffect(() => {
    if (writeTimerRef.current) clearTimeout(writeTimerRef.current);
    writeTimerRef.current = setTimeout(() => writeStorage(results), 200);
    return () => {
      if (writeTimerRef.current) clearTimeout(writeTimerRef.current);
    };
  }, [results]);

  const setResult = useCallback((sourceId, result) => {
    setResults((prev) => ({ ...prev, [sourceId]: { ...result, testedAt: Date.now() } }));
  }, []);

  // Mutator version for the 'testing' transition that shouldn't overwrite
  // an existing testedAt (it's not a completion).
  const setPendingResult = useCallback((sourceId, result) => {
    setResults((prev) => ({ ...prev, [sourceId]: result }));
  }, []);

  const removeResults = useCallback((ids) => {
    if (!ids || ids.length === 0) return;
    setResults((prev) => {
      const next = { ...prev };
      for (const id of ids) delete next[id];
      return next;
    });
  }, []);

  const clearAll = useCallback(() => setResults({}), []);

  return { results, setResult, setPendingResult, removeResults, clearAll };
};

export default useTestResults;
