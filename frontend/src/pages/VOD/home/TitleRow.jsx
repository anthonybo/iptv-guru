import React, { memo, useRef } from 'react';
import PosterFallback from '../PosterFallback';

/**
 * One row of posters (2026-11-25): a heading with "See all", posters that
 * scroll sideways (wheel, trackpad, or the arrow buttons on hover). Pointing at
 * a poster tells the page (the billboard follows it); clicking opens the title.
 */
// Memoised (2026-11-26): pointing at a poster changes the billboard, and without this every
// poster on the page (381 measured) re-rendered on each one, 45-68 ms a time in dev.
export const Poster = memo(function Poster({ item, onOpen, onPoint, wide = false, className = '' }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      onMouseEnter={onPoint ? () => onPoint(item) : undefined}
      onFocus={onPoint ? () => onPoint(item) : undefined}
      className={`group/p relative flex-none rounded-md text-left transition-transform duration-300 ease-out hover:z-[2] hover:scale-[1.05] focus-visible:z-[2] focus-visible:scale-[1.05] focus-visible:outline-none ${wide ? 'w-[260px] sm:w-[300px]' : 'w-[128px] sm:w-[158px] 2xl:w-[180px]'} ${className}`}
      title={item.year ? `${item.title} (${item.year})` : item.title}
    >
      <span className={`relative block overflow-hidden rounded-md bg-[#1b1e26] ring-white/0 transition group-focus-visible/p:ring-2 group-focus-visible/p:ring-white ${wide ? 'aspect-video' : 'aspect-[2/3]'}`}>
        <PosterFallback kind={item.kind} title={item.title} year={item.year} />
        {item.poster_url && (
          <img
            src={item.poster_url}
            alt=""
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
        )}
        {item.working > 0 && (
          <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-[rgba(11,12,16,.82)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-200" title={`Plays on ${item.working} of your working accounts`}>
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />{item.working}
          </span>
        )}
      </span>
    </button>
  );
});

function ScrollButton({ dir, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={dir < 0 ? 'Scroll left' : 'Scroll right'}
      className={`absolute bottom-3 top-1 z-[3] hidden w-10 items-center justify-center bg-[rgba(11,12,16,.6)] text-white opacity-0 transition group-hover/row:opacity-100 sm:flex ${dir < 0 ? 'left-0' : 'right-0'}`}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-6 w-6" aria-hidden="true"><path d={dir < 0 ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6'} /></svg>
    </button>
  );
}

export function Strip({ children }) {
  const ref = useRef(null);
  const by = (dir) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <div className="group/row relative">
      <ScrollButton dir={-1} onClick={() => by(-1)} />
      <div ref={ref} className="flex gap-2 overflow-x-auto px-6 pb-3 pt-1 [scrollbar-width:none] sm:px-10 [&::-webkit-scrollbar]:hidden">{children}</div>
      <ScrollButton dir={1} onClick={() => by(1)} />
    </div>
  );
}

export function RowHeading({ title, note, onSeeAll, badge }) {
  return (
    <h2 className="group/h mx-6 mb-2 flex items-baseline gap-3 text-[18px] font-bold text-white sm:mx-10" title={note || undefined}>
      {badge}
      {title}
      {onSeeAll && (
        <button type="button" onClick={onSeeAll} className="pointer-coarse:py-2.5 text-[13px] font-semibold text-white/50 transition hover:text-white focus-visible:outline-none focus-visible:text-white">
          See all ›
        </button>
      )}
    </h2>
  );
}

function TitleRow({ row, onOpen, onPoint, onSeeAll }) {
  return (
    <section className="mb-6">
      <RowHeading title={row.title} note={row.note} onSeeAll={onSeeAll ? () => onSeeAll(row) : null} />
      <Strip>{row.items.map((it) => <Poster key={it.id} item={it} onOpen={onOpen} onPoint={onPoint} />)}</Strip>
    </section>
  );
}

const left = (p) => {
  const s = Math.max(0, (p.duration_s || 0) - (p.position_s || 0));
  if (!p.duration_s) return null;
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m} min left`;
};

/** Continue Watching: wide cards with a progress bar; × removes one. */
export function ContinueRow({ items, onOpen, onRemove }) {
  if (!items?.length) return null;
  return (
    <section className="mb-6">
      <RowHeading title="Continue Watching" />
      <Strip>
        {items.map((p) => (
          <div key={p.id} className="group/c relative w-[260px] flex-none sm:w-[300px]">
            <button type="button" onClick={() => onOpen(p)} className="block w-full text-left focus-visible:outline-none">
              <span className="relative block aspect-video overflow-hidden rounded-md bg-[#1b1e26] ring-white transition group-focus-within/c:ring-2">
                {p.still_url && <img src={p.still_url} alt="" loading="lazy" className="h-full w-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
                <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition group-hover/c:opacity-100">
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-10 w-10 text-white drop-shadow" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" /></svg>
                </span>
              </span>
              <span className="mt-1.5 block truncate text-[13px] text-white/85">
                {p.title}{left(p) && <span className="text-white/45"> · {left(p)}</span>}
              </span>
              <span className="mt-1.5 block h-[3px] rounded bg-[#2a2e38]">
                <span className="block h-full rounded bg-red-600" style={{ width: `${p.duration_s ? Math.min(100, (p.position_s / p.duration_s) * 100) : 0}%` }} />
              </span>
            </button>
            <button
              type="button"
              onClick={() => onRemove(p)}
              aria-label={`Remove ${p.title} from Continue Watching`}
              title="Remove from Continue Watching"
              className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white/80 opacity-0 touch-show transition hover:text-white focus-visible:opacity-100 group-hover/c:opacity-100"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3.5 w-3.5" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
        ))}
      </Strip>
    </section>
  );
}

export default memo(TitleRow);
