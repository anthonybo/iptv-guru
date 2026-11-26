import React from 'react';
import { healthOf, healthRank, pickPlayableSource } from './sourceRanking';
import SourceCard from './SourceCard';
import SourceHealthNotice from './SourceHealthNotice';

// Source list — collapsed by default. Shows just the
// active source as a single full-width card with a
// "Switch source · N more" toggle. Expanded: full grid
// of every source. Saves screen height when the same
// title is on 10+ sources but keeps everything one click
// away.
const SourcesSection = ({
  sources,
  activeSourceId,
  setActiveSourceId,
  userPickedSourceRef,
  sourcesExpanded,
  setSourcesExpanded
}) => {
  const activeIndex = Math.max(0, sources.findIndex((s) => s.source_id === activeSourceId));
  const activeSrc = sources[activeIndex] || sources[0];
  // Copies on other accounts that play are always listed; the toggle covers the rest (2026-11-25).
  const seen = new Set([activeSrc?.source_id]);
  const working = sources.map((s, i) => ({ s, i })).filter(({ s }) => {
    if (s.play_state !== 'works' || seen.has(s.source_id)) return false;
    seen.add(s.source_id);
    return true;
  });
  const shownIdx = new Set(working.map((w) => w.i));
  const moreCount = Math.max(0, sources.length - 1 - working.length);
  const activeHealth = healthOf(activeSrc);
  // Only offer a swap that's an actual improvement — pointing at a
  // second expired account would be worse than saying nothing.
  const best = activeHealth.status === 'ok'
    ? null
    : pickPlayableSource(sources.filter((s) => s.source_id !== activeSrc.source_id));
  const alternate = best && healthRank(best) < healthRank(activeSrc) ? best : null;
  return (
    <div className="pt-2">
      {/* Section header — always shown */}
      <div className="flex items-baseline gap-2 mb-2">
        <span className="text-[17px] font-bold text-white">Play from</span>
        <span className="text-[13px] text-white/50">
          {sources.length} {sources.length === 1 ? 'copy' : 'copies'} · best first ·{' '}
          {new Set(sources.filter((x) => x.play_state === 'works').map((x) => x.source_id)).size} on accounts that play
        </span>
      </div>

      {/* Always-visible: the active source */}
      <SourceCard
        source={activeSrc}
        active
        index={activeIndex}
        onClick={() => { /* clicking the active card is a no-op */ }}
      />

      {/* Why this stream probably won't play, stated up front —
          directly under the card it's about. */}
      <SourceHealthNotice
        health={activeHealth}
        alternate={alternate}
        onUseAlternate={() => {
          userPickedSourceRef.current = true;
          setActiveSourceId(alternate.source_id);
        }}
      />

      {working.length > 0 && (
        <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {working.map(({ s, i }) => (
            <SourceCard
              key={s.movie_stream_id || s.series_source_id}
              source={s}
              active={false}
              index={i}
              onClick={() => { userPickedSourceRef.current = true; setActiveSourceId(s.source_id); }}
            />
          ))}
        </div>
      )}

      {/* Expand toggle — collapsed shows "Switch source · 12 more ▾",
          expanded shows "Hide alternates ▴" */}
      {moreCount > 0 && (
        <button
          type="button"
          onClick={() => setSourcesExpanded((v) => !v)}
          className="mt-1.5 w-full flex items-center justify-center gap-2 h-8 px-3 rounded-md border border-dashed border-slate-800 bg-slate-900/30 hover:bg-slate-900/60 hover:border-slate-700 text-slate-500 hover:text-slate-300 font-mono text-[10px] uppercase tracking-[0.18em] transition"
          aria-expanded={sourcesExpanded}
        >
          {sourcesExpanded ? (
            <>
              <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <polyline points="18 15 12 9 6 15" />
              </svg>
              Hide alternates
            </>
          ) : (
            <>
              <span>{working.length ? 'Untested and other copies' : 'Switch source'}</span>
              <span className="text-slate-700">·</span>
              <span className="tabular-nums normal-case">{moreCount}</span>
              <span>more</span>
              <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </>
          )}
        </button>
      )}

      {/* Expanded — the rest of the sources in a 2-col grid */}
      {sourcesExpanded && moreCount > 0 && (
        <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {sources
            .map((s, i) => ({ s, i }))
            .filter(({ i }) => i !== activeIndex && !shownIdx.has(i))
            .map(({ s, i }) => (
              <SourceCard
                key={s.movie_stream_id || s.series_source_id}
                source={s}
                active={false}
                index={i}
                onClick={() => {
                  userPickedSourceRef.current = true;
                  setActiveSourceId(s.source_id);
                }}
              />
            ))}
        </div>
      )}
    </div>
  );
};

export default SourcesSection;
