import { useEffect, useState } from 'react';
import { SORT_OPTIONS, DEFAULT_SORT_KEY } from '../utils';

// Sort state — global default + per-domain overrides. Persisted to
// localStorage so the user's preference survives reloads. Effective
// sort key for a domain card = override OR global default.
const SORT_STORAGE_KEY = 'myiptvs.sortPrefs.v1';

export function useSortPrefs() {
  const [globalSortKey, setGlobalSortKey] = useState(DEFAULT_SORT_KEY);
  const [domainSortKeys, setDomainSortKeys] = useState({}); // { [domainKey]: sortKey }

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SORT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.global && SORT_OPTIONS[parsed.global]) {
        setGlobalSortKey(parsed.global);
      }
      if (parsed?.byDomain && typeof parsed.byDomain === 'object') {
        // Drop any keys that no longer exist in SORT_OPTIONS so a stale
        // pref from an older version doesn't poison the resolver.
        const cleaned = {};
        for (const [k, v] of Object.entries(parsed.byDomain)) {
          if (SORT_OPTIONS[v]) cleaned[k] = v;
        }
        setDomainSortKeys(cleaned);
      }
    } catch {
      // Corrupt blob — leave defaults.
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        SORT_STORAGE_KEY,
        JSON.stringify({ global: globalSortKey, byDomain: domainSortKeys })
      );
    } catch {
      // Quota / serialization issues — non-fatal.
    }
  }, [globalSortKey, domainSortKeys]);

  // Effective sort key for a given domain (override OR global default).
  const sortKeyForDomain = (domainKey) =>
    domainSortKeys[domainKey] || globalSortKey;

  const setSortForDomain = (domainKey, sortKey) => {
    setDomainSortKeys((prev) => {
      const next = { ...prev };
      if (!sortKey || sortKey === '__inherit__') {
        delete next[domainKey];
      } else {
        next[domainKey] = sortKey;
      }
      return next;
    });
  };

  const resetAllDomainSortOverrides = () => setDomainSortKeys({});

  return {
    globalSortKey,
    setGlobalSortKey,
    domainSortKeys,
    sortKeyForDomain,
    setSortForDomain,
    resetAllDomainSortOverrides,
  };
}

export default useSortPrefs;
