import React, { useCallback, useEffect, useRef, useState } from 'react';
import vodService from '../../../services/vodService';
import { Poster } from '../home/TitleRow';
import FilterRail, { RELEASED, releasedKey } from './FilterRail';

// Hand-picked rows (backend services/vodCollections.js).
const COLLECTION_NAMES = { cops: 'Cop shows' };

/**
 * Movies & TV grid (2026-11-25): "See all" on a row, or a search. Posters in a
 * grid with the filter rail; only titles that play unless "Show them anyway".
 * query: { kind, search, genre, service, collection, sort, yearFrom, yearTo, all, title }
 */
const SORTS = [
  { key: 'relevance', label: 'Best match', search: true },
  { key: 'newest', label: 'Newest releases', collection: true }, // short lists only (stand-up): pages by offset
  { key: 'recent', label: 'Newest added' },
  { key: 'popular', label: 'Most carried' },
  { key: 'rating', label: 'Rating' },
  { key: 'title', label: 'A–Z' },
];

export default function VodGrid({ query, onChange, onOpen }) {
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [hidden, setHidden] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [genres, setGenres] = useState([]);
  const [categories, setCategories] = useState([]);
  const sentinel = useRef(null);
  const reqRef = useRef(null);
  const kind = query.kind === 'series' ? 'series' : 'movie';

  useEffect(() => {
    let alive = true;
    vodService.getGenres(kind).then((d) => { if (alive) setGenres(d.genres || []); }).catch(() => {});
    vodService.getCategories(kind).then((d) => { if (alive) setCategories(d.categories || []); }).catch(() => {});
    return () => { alive = false; };
  }, [kind]);

  const fetchPage = useCallback(async (after) => {
    reqRef.current?.abort();
    const ac = new AbortController();
    reqRef.current = ac;
    setLoading(true);
    setError(null);
    try {
      const fetcher = kind === 'movie' ? vodService.getMovies : vodService.getSeriesList;
      const d = await fetcher({ ...query, pageSize: 48, cursor: after || undefined, signal: ac.signal });
      const page = (kind === 'movie' ? d.movies : d.series) || [];
      setItems((prev) => (after ? prev.concat(page) : page).map((t) => ({ ...t, kind })));
      setCursor(d.nextCursor || null);
      setHasMore(!!d.hasMore);
      if (!after) setHidden(d.hidden ?? null);
    } catch (e) {
      if (e?.name !== 'CanceledError') setError(e?.response?.data?.error || e.message || 'Could not load titles');
    } finally {
      if (reqRef.current === ac) setLoading(false);
    }
  }, [kind, query]);

  // A new query starts over (debounced a little for typing).
  useEffect(() => {
    setItems([]);
    setHidden(null);
    const t = setTimeout(() => fetchPage(null), query.search ? 250 : 0);
    return () => clearTimeout(t);
  }, [fetchPage, query.search]);

  // Infinite scroll: the next page when the bottom comes into view.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore) return undefined;
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting && !loading && cursor) fetchPage(cursor); }, { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loading, cursor, fetchPage]);

  const chips = [
    query.genre && { k: 'genre', label: query.genre, clear: { genre: null } },
    query.service && { k: 'service', label: query.service, clear: { service: null } },
    query.collection && { k: 'col', label: COLLECTION_NAMES[query.collection] || query.collection, clear: { collection: null } },
    query.sourceId && { k: 'acct', label: (categories.find((c) => String(c.source_id) === String(query.sourceId)) || {}).source_nickname || (categories.find((c) => String(c.source_id) === String(query.sourceId)) || {}).source_name || 'One account', clear: { sourceId: null, categoryId: null } },
    releasedKey(query) && { k: 'rel', label: RELEASED.find((r) => r.key === releasedKey(query)).label, clear: { yearFrom: null, yearTo: null } },
  ].filter(Boolean);
  const heading = query.search ? `“${query.search}”` : query.title || (kind === 'movie' ? 'Movies' : 'TV shows');

  return (
    <div className="flex min-h-[calc(100vh-64px)]">
      <FilterRail query={query} genres={genres} categories={categories} onChange={onChange} />
      <section className="min-w-0 flex-1 px-6 pb-20 pt-5 sm:pr-10 lg:pl-5">
        <div className="mb-4 flex flex-wrap items-center gap-2.5">
          <h1 className="mr-1 text-[26px] font-extrabold tracking-[-0.02em] text-white">{heading}</h1>
          <div className="inline-flex overflow-hidden rounded-md border border-white/15" role="group" aria-label="Movies or TV shows">
            {[['movie', 'Movies'], ['series', 'TV shows']].map(([k, l]) => (
              <button key={k} type="button" aria-pressed={kind === k} onClick={() => onChange({ kind: k, genre: null, sourceId: null, categoryId: null })} className={`h-8 px-3 text-[13px] font-semibold ${kind === k ? 'bg-white text-[#0b0c10]' : 'text-white/70 hover:text-white'}`}>{l}</button>
            ))}
          </div>
          {chips.map((c) => (
            <button key={c.k} type="button" onClick={() => onChange(c.clear)} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white/10 px-2.5 text-[13px] text-white hover:bg-white/15" aria-label={`Remove filter ${c.label}`}>
              {c.label}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3 w-3" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          ))}
          <span className="flex-1" />
          <label className="inline-flex items-center gap-2 text-[13px] text-white/60">
            Sort
            <select value={query.sort || (query.search ? 'relevance' : 'recent')} onChange={(e) => onChange({ sort: e.target.value })} className="h-8 rounded-md border border-white/15 bg-[#15181f] px-2 text-[13px] text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60">
              {SORTS.filter((s) => (!s.search || query.search) && (!s.collection || query.collection)).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
        </div>

        {query.all && (
          <p className="mb-4 text-[13px] text-amber-200/90">
            Showing everything, including titles only on accounts that failed or haven't passed a stream test; many won't play.{' '}
            <button type="button" onClick={() => onChange({ all: false })} className="font-semibold text-white underline underline-offset-2">Only what plays</button>
          </p>
        )}
        {error && <p className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-[13px] text-rose-200">{error}</p>}

        <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-x-3 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
          {items.map((it) => (
            <div key={it.id} className="min-w-0">
              <Poster item={it} onOpen={onOpen} className="!w-full" />
              <p className="mt-1.5 truncate text-[13px] text-white">{it.title} {it.year && <span className="text-white/45">{it.year}</span>}</p>
            </div>
          ))}
          {loading && Array.from({ length: items.length ? 6 : 18 }, (_, i) => <div key={`s${i}`} className="aspect-[2/3] animate-pulse rounded-md bg-white/[0.06]" />)}
        </div>
        <div ref={sentinel} className="h-px" />

        {!loading && !items.length && !error && (
          <p className="mt-6 text-[14px] text-white/60">{query.all ? 'Nothing matches.' : 'Nothing that plays matches.'}</p>
        )}
        {!query.all && hidden > 0 && !loading && (
          <p className="mt-8 text-[13px] text-white/55">
            {hidden >= 2000 ? '2,000+' : hidden.toLocaleString()} more {hidden === 1 ? 'match only exists' : 'matches only exist'} on accounts that failed or haven't passed a stream test.{' '}
            <button type="button" onClick={() => onChange({ all: true })} className="font-semibold text-white underline underline-offset-2">Show them anyway</button>
          </p>
        )}
      </section>
    </div>
  );
}
