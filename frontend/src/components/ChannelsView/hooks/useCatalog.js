import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import catalog from '../../../services/channelCatalogService';

const PAGE = 100;
const SEARCH_KEY = 'channelsSearchTerm';
export const copyKey = (r) => `${r.sourceId}:${r.id}`;
const toggleIn = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
const errorText = (e) => e?.response?.data?.message || e?.message || 'Something went wrong';
const aborted = (e) => e?.name === 'AbortError' || e?.name === 'CanceledError' || e?.code === 'ERR_CANCELED';

/**
 * The Channels page's faceted table: filters, paged account copies, filter
 * counts, row selection, and feed tests whose results land in the rows.
 */
export function useCatalog({ initialSourceId = null } = {}) {
  const [search, setSearch] = useState(() => { try { return sessionStorage.getItem(SEARCH_KEY) || ''; } catch { return ''; } });
  const [debounced, setDebounced] = useState(search);
  const [categories, setCategories] = useState([]);
  const [sources, setSources] = useState(() => (initialSourceId ? [initialSourceId] : []));
  const [guide, setGuide] = useState(null);
  const [health, setHealth] = useState([]);
  // No key: by name, or in a search's own order while searching (sorting
  // every match of a broad search is what timed out).
  const [sort, setSortKey] = useState({ key: null, dir: 'asc' });

  const [rows, setRows] = useState([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  // Rows on screen belong to the previous filters until the new first page lands.
  const [stale, setStale] = useState(false);

  const [facets, setFacets] = useState(null);
  const [facetsLoading, setFacetsLoading] = useState(true);
  const [categoryQuery, setCategoryQuery] = useState('');
  const [categoryOptions, setCategoryOptions] = useState(null);

  const [selected, setSelected] = useState(() => new Set());
  const [run, setRun] = useState(null); // { done, total, current, error, stopped }
  const runCtrl = useRef(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    try { if (search) sessionStorage.setItem(SEARCH_KEY, search); else sessionStorage.removeItem(SEARCH_KEY); } catch { /* storage blocked */ }
    return () => clearTimeout(t);
  }, [search]);

  // A source picked elsewhere (My IPTV Sources "View") narrows to that account.
  useEffect(() => { if (initialSourceId) setSources([initialSourceId]); }, [initialSourceId]);

  const filters = useMemo(() => ({ search: debounced, categories, sources, guide, health, sort: sort.key, dir: sort.dir }),
    [debounced, categories, sources, guide, health, sort]);
  const filterKey = JSON.stringify(filters);

  // New filters: start again at page 1.
  useEffect(() => { setPage(1); setSelected(new Set()); setStale(true); }, [filterKey]);

  // The filters a page number belongs to: when they change, the page resets
  // to 1 in the same pass, and a later page of the new filters must not load.
  const pageOf = useRef(filterKey);
  useEffect(() => {
    if (pageOf.current !== filterKey) {
      pageOf.current = filterKey;
      if (page !== 1) return undefined;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    catalog.list(filters, { page, limit: PAGE, signal: ctrl.signal })
      .then((r) => {
        setRows((prev) => (page === 1 ? r.rows : [...prev, ...r.rows]));
        setHasMore(r.hasMore);
        setLoading(false);
        setStale(false);
      })
      .catch((e) => {
        if (aborted(e)) return;
        setError(errorText(e));
        setHasMore(false);
        setLoading(false);
        setStale(false);
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, page, attempt]);

  useEffect(() => {
    const ctrl = new AbortController();
    setFacetsLoading(true);
    catalog.facets(filters, { signal: ctrl.signal })
      .then((f) => { setFacets(f); setFacetsLoading(false); })
      .catch((e) => { if (!aborted(e)) { setFacets(null); setFacetsLoading(false); } });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, attempt]);

  // The category picker's own search ("Search 5,005 categories").
  useEffect(() => {
    if (!categoryQuery.trim()) { setCategoryOptions(null); return undefined; }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      catalog.facets(filters, { categoryQuery: categoryQuery.trim(), signal: ctrl.signal })
        .then((f) => setCategoryOptions(f.categories || []))
        .catch((e) => { if (!aborted(e)) setCategoryOptions([]); });
    }, 250);
    return () => { clearTimeout(t); ctrl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryQuery, filterKey]);

  // Counts can change while the page is open (an account just added finishes
  // indexing), so a filter menu asks again each time it opens.
  const refreshFacets = useCallback(() => {
    catalog.facets(filters).then(setFacets).catch(() => {});
  }, [filters]);

  const loadMore = useCallback(() => { if (!loading && hasMore) setPage((p) => p + 1); }, [loading, hasMore]);
  const retry = useCallback(() => { setPage(1); setAttempt((n) => n + 1); }, []);
  const setSort = useCallback((key) => setSortKey((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' })), []);
  const clearAll = useCallback(() => { setCategories([]); setSources([]); setGuide(null); setHealth([]); setSearch(''); }, []);

  const toggleSelect = useCallback((key) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  }), []);
  const selectAll = useCallback(() => setSelected((prev) => (prev.size === rows.length ? new Set() : new Set(rows.map(copyKey)))), [rows]);
  const clearSelection = useCallback(() => setSelected(new Set()), []);

  const applyResult = useCallback((r) => {
    if (r.status === 'skipped') return;
    const key = `${r.sourceId}:${r.channelId}`;
    setRows((prev) => prev.map((row) => (copyKey(row) === key
      ? { ...row, feedStatus: r.status, resolution: r.resolution, responseMs: r.responseMs, feedError: r.error, testedAt: r.testedAt }
      : row)));
  }, []);

  /** Test copies one at a time; results show in their rows as they finish. */
  const testCopies = useCallback(async (copies) => {
    if (!copies.length || runCtrl.current) return;
    const ctrl = new AbortController();
    runCtrl.current = ctrl;
    let done = 0;
    const skipped = [];
    setRun({ done: 0, total: copies.length, current: copies[0], error: null, skipped });
    try {
      await catalog.test(copies.map((c) => ({ sourceId: c.sourceId, channelId: c.id })), {
        signal: ctrl.signal,
        onResult: (r) => {
          done += 1;
          if (r.status === 'skipped') skipped.push(r);
          applyResult(r);
          setRun({ done, total: copies.length, current: copies[done] || null, error: null, skipped: [...skipped] });
        },
      });
      setRun((s) => ({ ...s, current: null, finished: true }));
    } catch (e) {
      if (aborted(e)) setRun((s) => ({ ...s, current: null, stopped: true }));
      else setRun((s) => ({ ...s, current: null, error: errorText(e) }));
    } finally {
      runCtrl.current = null;
      // Counts for Feed health changed.
      catalog.facets(filters).then(setFacets).catch(() => {});
    }
  }, [applyResult, filters]);
  const stopTests = useCallback(() => { runCtrl.current?.abort(); }, []);
  const dismissRun = useCallback(() => setRun(null), []);

  return {
    search, setSearch,
    categories, toggleCategory: (c) => setCategories((l) => toggleIn(l, c)),
    sources, toggleSource: (s) => setSources((l) => toggleIn(l, s)),
    guide, setGuide,
    health, toggleHealth: (h) => setHealth((l) => toggleIn(l, h)),
    sort, setSort, clearAll,
    rows, hasMore, loading, stale, error, loadMore, retry,
    facets, facetsLoading, refreshFacets, categoryQuery, setCategoryQuery, categoryOptions,
    selected, toggleSelect, selectAll, clearSelection,
    run, testCopies, stopTests, dismissRun,
  };
}
