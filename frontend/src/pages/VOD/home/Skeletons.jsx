import React, { useEffect, useState } from 'react';
import { Strip } from './TitleRow';

/**
 * Loading shapes for Movies & TV (2026-11-26): the billboard, rows and a title
 * page drawn in their final layout with a light sweeping across them, so the
 * page reads as "on its way" instead of black and empty. The sweep stops for
 * people who ask for reduced motion.
 */
export const shimmer = 'relative overflow-hidden bg-white/[0.06] after:absolute after:inset-0 after:-translate-x-full after:animate-[vodshimmer_1.6s_ease-in-out_infinite] after:bg-[linear-gradient(90deg,transparent,rgba(255,255,255,.07),transparent)] motion-reduce:after:hidden';

export function BillboardSkeleton({ tall = false }) {
  return (
    <section aria-hidden="true" className={`relative overflow-hidden ${tall ? 'h-[70vh] min-h-[460px] max-h-[760px]' : 'h-[62vh] min-h-[420px] max-h-[660px]'}`}>
      <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_75%_30%,rgba(255,255,255,.05),transparent_60%)]" />
      <div className={`absolute left-6 right-6 max-w-[640px] sm:left-10 ${tall ? 'bottom-14' : 'bottom-24'}`}>
        <div className={`mb-4 h-12 w-[min(440px,80%)] rounded-md ${shimmer}`} />
        <div className={`mb-3 h-4 w-56 rounded ${shimmer}`} />
        <div className={`mb-2 h-3.5 w-[min(560px,95%)] rounded ${shimmer}`} />
        <div className={`mb-5 h-3.5 w-[min(420px,75%)] rounded ${shimmer}`} />
        <div className="flex gap-3">
          <div className={`h-12 w-32 rounded-lg ${shimmer}`} />
          <div className={`h-12 w-36 rounded-lg ${shimmer}`} />
        </div>
      </div>
    </section>
  );
}

const SLOW_MS = 4000;

/** Rows on their way. After a few seconds it says why: the first build after adding accounts takes a while. */
export function RowsSkeleton() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), SLOW_MS); return () => clearTimeout(t); }, []);
  return (
    <div aria-busy="true" aria-label="Loading rows">
      {slow && (
        <p role="status" className="mx-6 mb-4 flex items-center gap-2.5 text-[13.5px] text-white/60 sm:mx-10">
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/20 border-t-white/70 motion-reduce:animate-none" aria-hidden="true" />
          Gathering titles that play on your accounts. The first time takes a little while; after that this page opens at once.
        </p>
      )}
      {[0, 1, 2, 3].map((r) => (
        <section key={r} className="mb-7">
          <div className={`mx-6 mb-3 h-5 w-52 rounded sm:mx-10 ${shimmer}`} style={{ width: [208, 260, 180, 230][r] }} />
          <Strip>{Array.from({ length: 10 }, (_, i) => <div key={i} className={`aspect-[2/3] w-[128px] flex-none rounded-md sm:w-[158px] 2xl:w-[180px] ${shimmer}`} />)}</Strip>
        </section>
      ))}
    </div>
  );
}

/** A title page on its way: what the poster already told us (title, art) with the rest drawn in place. */
export function DetailSkeleton({ peek, children }) {
  const bg = peek?.backdrop_url || peek?.poster_url;
  return (
    <div className="relative pb-20" aria-busy="true" aria-label={peek?.title ? `Loading ${peek.title}` : 'Loading title'}>
      <section className="relative h-[70vh] min-h-[460px] max-h-[760px] overflow-hidden">
        {bg && <div className={`absolute inset-0 animate-[vodfade_.45s_ease-out] bg-cover ${peek.backdrop_url ? 'bg-[center_22%]' : 'bg-[length:auto_100%] bg-[right_8%_center] bg-no-repeat'}`} style={{ backgroundImage: `url("${bg}")` }} />}
        <div className="absolute inset-0 bg-[linear-gradient(90deg,#0b0c10_12%,rgba(11,12,16,.82)_34%,rgba(11,12,16,.3)_62%,rgba(11,12,16,0)_82%),linear-gradient(0deg,#0b0c10_2%,rgba(11,12,16,0)_44%)]" />
        <div className="absolute bottom-14 left-6 right-6 z-[2] max-w-[640px] sm:left-10">
          {peek?.title
            ? <h1 className="mb-3 text-[clamp(32px,4.6vw,62px)] font-extrabold leading-[.95] tracking-[-0.035em] text-white [text-wrap:balance]">{peek.title}</h1>
            : <div className={`mb-4 h-12 w-[min(440px,80%)] rounded-md ${shimmer}`} />}
          {peek?.year ? <p className="mb-3 text-[15px] text-white/85">{peek.year}</p> : <div className={`mb-3 h-4 w-40 rounded ${shimmer}`} />}
          <div className={`mb-2 h-3.5 w-[min(560px,95%)] rounded ${shimmer}`} />
          <div className={`mb-5 h-3.5 w-[min(420px,75%)] rounded ${shimmer}`} />
          <div className="flex items-center gap-3">
            <div className={`h-12 w-32 rounded-lg ${shimmer}`} />
            <div className={`h-12 w-28 rounded-lg ${shimmer}`} />
            <span className="ml-1 text-[13px] text-white/55">Finding copies that play…</span>
          </div>
        </div>
      </section>
      {children}
      <div className="mx-auto max-w-[1400px] space-y-3 px-6 sm:px-10">
        <div className={`h-5 w-28 rounded ${shimmer}`} />
        {[0, 1, 2].map((i) => <div key={i} className={`h-[68px] rounded-lg ${shimmer}`} />)}
      </div>
    </div>
  );
}
