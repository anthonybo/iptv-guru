import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import vodService from '../../../services/vodService';
import Billboard from './Billboard';
import TitleRow, { ContinueRow, Poster, RowHeading } from './TitleRow';
import { BillboardSkeleton, RowsSkeleton } from './Skeletons';

/**
 * Movies & TV home (2026-11-25), the web version of the TV app's Billboard +
 * Rows: a billboard that follows the poster under the pointer, then Continue
 * Watching, My List and rows of titles that play (new, popular, one per
 * streaming service, genres). "See all" opens the grid with that row's filter.
 *
 * kind: 'all' | 'movie' | 'series' | 'list'
 */
const POINT_DELAY_MS = 280; // as on the TV: the billboard changes once the pointer settles
// The last rows each section showed, so coming back to it draws at once while they refresh.
const lastHome = new Map(); // kind -> data
export const forgetLastHome = () => lastHome.clear(); // tests
const firstFeatured = (d) => d.rows.flatMap((r) => r.items).find((t) => t.backdrop_url) || d.rows[0]?.items[0] || null;

export default function VodHome({ kind, onOpen, onSeeAll }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [featured, setFeatured] = useState(null);
  const pointTimer = useRef(0);
  // Callbacks that keep their identity, so memoised rows and posters skip re-rendering when the billboard changes.
  const handlers = useRef({ onOpen, onSeeAll });
  handlers.current = { onOpen, onSeeAll };
  const open = useCallback((...args) => handlers.current.onOpen(...args), []);
  const seeAll = useCallback((row) => handlers.current.onSeeAll(row), []);

  const load = useCallback((signal) => {
    setError(null);
    return vodService.getHome(kind === 'list' ? 'all' : kind, { signal })
      .then((d) => {
        lastHome.set(kind, d);
        setData(d);
        // The billboard starts on the first title with a backdrop.
        setFeatured((f) => f || firstFeatured(d));
      })
      .catch((e) => { if (e?.name !== 'CanceledError') setError(e?.response?.data?.error || e.message || 'Could not load Movies & TV'); });
  }, [kind]);

  useEffect(() => {
    const ac = new AbortController();
    const seen = lastHome.get(kind) || null;
    setData(seen);
    setFeatured(seen ? firstFeatured(seen) : null);
    load(ac.signal);
    return () => { ac.abort(); clearTimeout(pointTimer.current); };
  }, [load]);

  const onPoint = useCallback((item) => {
    clearTimeout(pointTimer.current);
    pointTimer.current = setTimeout(() => setFeatured(item), POINT_DELAY_MS);
  }, []);

  const removeContinue = async (p) => {
    setData((d) => ({ ...d, continue: d.continue.filter((x) => x.id !== p.id) }));
    try { await vodService.clearProgress(p.id); } catch (_) { load(); }
  };

  const list = useMemo(() => data?.list || [], [data]);
  const listRow = useMemo(() => ({ key: 'list', title: 'My List', items: list }), [list]);

  if (error) {
    return (
      <div className="px-10 pb-16 pt-28">
        <p className="max-w-xl rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-[13px] text-rose-200">{error}</p>
        <button type="button" onClick={() => load()} className="mt-3 text-[13px] font-semibold text-white/70 hover:text-white">Try again</button>
      </div>
    );
  }

  const rows = data?.rows || [];
  return (
    <div className="pb-20">
      {data ? (
        <Billboard
          item={featured}
          onPlay={featured ? () => onOpen(featured, { play: true }) : null}
          onInfo={featured ? () => onOpen(featured) : null}
        />
      ) : <BillboardSkeleton />}
      <div className="relative z-[3] -mt-20">
        {!data && <RowsSkeleton />}
        {data && kind !== 'list' && <ContinueRow items={data.continue} onOpen={(p) => onOpen({ id: p.id, kind: p.kind, title: p.title }, { resume: true })} onRemove={removeContinue} />}
        {data && list.length > 0 && kind !== 'list' && (
          <TitleRow row={listRow} onOpen={open} onPoint={onPoint} />
        )}
        {data && kind === 'list' && <ListGrid items={list} onOpen={onOpen} onPoint={onPoint} />}
        {data && kind !== 'list' && rows.map((r) => (
          <TitleRow key={r.key} row={r} onOpen={open} onPoint={onPoint} onSeeAll={seeAll} />
        ))}
        {data && kind !== 'list' && rows.length === 0 && (
          <p className="mx-10 text-[14px] text-white/60">No titles play right now: none of your accounts with movies or shows passed a stream test in the last two weeks. The background tester checks every account; titles appear as they pass.</p>
        )}
      </div>
    </div>
  );
}

function ListGrid({ items, onOpen, onPoint }) {
  if (!items.length) return <p className="mx-10 text-[14px] text-white/60">Nothing in My List yet. Open a title and choose “My List” to keep it here.</p>;
  return (
    <section className="mb-6">
      <RowHeading title="My List" />
      <div className="mx-6 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-3 gap-y-5 sm:mx-10">
        {items.map((it) => <Poster key={it.id} item={it} onOpen={onOpen} onPoint={onPoint} className="!w-auto" />)}
      </div>
    </section>
  );
}
