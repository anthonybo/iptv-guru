import React from 'react';

/**
 * The billboard (2026-11-25), from the TV app's Movies & TV: the backdrop of
 * one title fills the top of the page, with its facts, plot, how many working
 * accounts carry it, Play and More info. On the home page it follows the
 * poster under the pointer.
 */
export const fmtRuntime = (s) => {
  if (!s) return null;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
};

const Dot = () => <span className="h-[3px] w-[3px] rounded-full bg-white/50" aria-hidden="true" />;

export default function Billboard({ item, playLabel = 'Play', onPlay, onInfo, extra = null, tall = false }) {
  if (!item) return <div className={tall ? 'h-[62vh] min-h-[420px]' : 'h-[56vh] min-h-[400px]'} />;
  const bg = item.backdrop_url || item.poster_url;
  const posterOnly = !item.backdrop_url;
  const facts = [
    item.year && <span key="y">{item.year}</span>,
    item.rating > 0 && <span key="r" className="rounded bg-[#f5c518] px-1.5 py-px text-[12px] font-extrabold text-black">★ {Number(item.rating).toFixed(1)}</span>,
    fmtRuntime(item.runtime_secs) && <span key="t">{fmtRuntime(item.runtime_secs)}</span>,
    (item.genres || []).length > 0 && <span key="g">{item.genres.slice(0, 2).join(', ')}</span>,
  ].filter(Boolean);
  return (
    <section className={`relative overflow-hidden ${tall ? 'h-[70vh] min-h-[460px] max-h-[760px]' : 'h-[62vh] min-h-[420px] max-h-[660px]'}`}>
      {bg && (
        <div
          key={bg}
          className={`absolute inset-0 animate-[vodfade_.45s_ease-out] bg-cover ${posterOnly ? 'bg-[length:auto_100%] bg-[right_8%_center] bg-no-repeat' : 'bg-[center_22%]'}`}
          style={{ backgroundImage: `url("${bg}")` }}
        />
      )}
      <div className="absolute inset-0 bg-[linear-gradient(90deg,#0b0c10_12%,rgba(11,12,16,.82)_34%,rgba(11,12,16,.3)_62%,rgba(11,12,16,0)_82%),linear-gradient(0deg,#0b0c10_2%,rgba(11,12,16,0)_44%)]" />
      <div className={`absolute left-6 right-6 z-[2] max-w-[640px] sm:left-10 ${tall ? 'bottom-14' : 'bottom-24'}`}>
        <h1 className="mb-3 text-[clamp(32px,4.6vw,62px)] font-extrabold leading-[.95] tracking-[-0.035em] text-white [text-wrap:balance]">{item.title}</h1>
        {facts.length > 0 && (
          <div className="mb-2.5 flex flex-wrap items-center gap-2.5 text-[15px] text-white/85">
            {facts.flatMap((f, i) => (i ? [<Dot key={`d${i}`} />, f] : [f]))}
          </div>
        )}
        {item.overview && <p className="mb-3 line-clamp-3 text-[15.5px] leading-relaxed text-white/80">{item.overview}</p>}
        {item.working > 0 && (
          <p className="mb-4 flex items-center gap-2 text-[13.5px] text-white/70">
            <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
            Plays on <b className="text-white">{item.working}</b> of your working accounts
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          {onPlay && (
            <button type="button" onClick={onPlay} className="inline-flex h-12 items-center gap-2.5 rounded-lg bg-white px-6 text-[16px] font-extrabold text-[#0b0c10] transition hover:bg-white/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-[17px] w-[17px]" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" /></svg>
              {playLabel}
            </button>
          )}
          {onInfo && (
            <button type="button" onClick={onInfo} className="inline-flex h-12 items-center gap-2.5 rounded-lg bg-[rgba(110,114,125,.55)] px-5 text-[16px] font-bold text-white backdrop-blur transition hover:bg-[rgba(110,114,125,.75)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-[17px] w-[17px]" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
              More info
            </button>
          )}
          {extra}
        </div>
      </div>
    </section>
  );
}
