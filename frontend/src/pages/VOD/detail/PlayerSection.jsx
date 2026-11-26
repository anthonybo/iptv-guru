import React from 'react';
import QualityMenu from './QualityMenu';
import HandoffPlayer from './HandoffPlayer';
import { openInVlc } from './externalPlayer';
import { labelForHeight, effectiveHeight } from './playbackLabels';

// Player area — trailer iframe takes precedence when active,
// stream player otherwise. Single shared region so switching
// between Play and Trailer never doubles up the UI. Wrapped
// in a ref so we can scrollIntoView when playback starts.
const PlayerSection = ({
  playerSectionRef,
  kind,
  row,
  trailerYtId,
  setTrailerYtId,
  streamSrc,
  streamTier,
  streamVlcUrl,
  streamProbe,
  qualityHeight,
  streamPlayerHeight,
  setStreamPlayerHeight,
  playingEpisode,
  handleQualityChange,
  startAt = 0,
  onProgress,
  onStuck
}) => (
  <div ref={playerSectionRef} className="mt-6 scroll-mt-4">
    {/* Now-Playing pill — gives immediate context after the
        page scrolls. For series, surfaces the active S/E +
        title; for movies + trailers, just the medium. */}
    <div className="mb-3 flex items-center gap-2 flex-wrap">
      <span className="inline-flex items-center gap-1.5 h-6 px-2 rounded-md border border-cyan-500/40 bg-cyan-500/[0.08] font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-cyan-200">
        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
        {trailerYtId ? 'Trailer' : 'Now Playing'}
      </span>
      {streamSrc && playingEpisode && (
        <span className="font-mono text-[11px] tabular-nums text-slate-400">
          S{String(playingEpisode.seasonNumber || 0).padStart(2, '0')}
          E{String(playingEpisode.episode_number || 0).padStart(2, '0')}
          <span className="text-slate-700 mx-1.5">·</span>
          <span className="text-slate-200 normal-case tracking-normal">
            {playingEpisode.title || `Episode ${playingEpisode.episode_number}`}
          </span>
        </span>
      )}
      {streamSrc && kind === 'movie' && (
        <span className="font-mono text-[11px] tabular-nums text-slate-400 normal-case tracking-normal">
          {row.title}
        </span>
      )}
      {/* Spacer pushes the playback chips to the right edge */}
      <span className="flex-1 min-w-2" />
      {/* Tier + resolution + quality chips — moved out of the
          player overlay so they don't block the picture. They
          sit in the Now-Playing bar alongside the title for
          the same horizontal real estate. */}
      {!trailerYtId && streamTier && (
        <span
          className="inline-flex items-center h-6 px-2 rounded-md border border-slate-700/60 bg-slate-900/60 font-mono text-[10px] uppercase tracking-[0.18em] text-slate-300"
          title="Backend playback path"
        >
          {streamTier}
        </span>
      )}
      {!trailerYtId && (qualityHeight || streamPlayerHeight || streamProbe?.height) && (
        <span
          className="inline-flex items-center h-6 px-2 rounded-md border border-cyan-500/30 bg-cyan-500/[0.06] font-mono text-[10px] uppercase tracking-[0.18em] text-cyan-200"
          title={qualityHeight ? 'Output forced via server re-encode' : 'Source resolution (native)'}
        >
          {/* qualityHeight is the user's explicit choice — show
              it first so a fresh "switch to 480" doesn't flash
              the previous stream's stale videoHeight while the
              new ffmpeg pipe spins up. Without a forced height
              the real <video> videoHeight is the ground truth. */}
          {labelForHeight(qualityHeight || streamPlayerHeight || effectiveHeight(streamProbe?.height, streamProbe?.width))}
          {qualityHeight ? (
            <span className="ml-1.5 text-amber-300 normal-case tracking-normal">· forced</span>
          ) : null}
        </span>
      )}
      {!trailerYtId && streamSrc && (
        <QualityMenu
          sourceHeight={streamProbe?.height || null}
          qualityHeight={qualityHeight}
          onChange={handleQualityChange}
        />
      )}
    </div>

    {trailerYtId ? (
      <>
        <div className="relative aspect-video w-full rounded-lg overflow-hidden border border-slate-800 bg-black">
          <iframe
            key={trailerYtId}
            title="Trailer"
            src={`https://www.youtube-nocookie.com/embed/${trailerYtId}?autoplay=1&rel=0&modestbranding=1`}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            className="absolute inset-0 w-full h-full"
            frameBorder="0"
          />
        </div>
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            onClick={() => setTrailerYtId(null)}
            className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500 hover:text-slate-200 transition"
          >
            Close trailer
          </button>
        </div>
      </>
    ) : (
      streamSrc ? (
        <HandoffPlayer
          src={streamSrc}
          poster={row.backdrop_url || row.poster_url}
          onVlcLink={streamVlcUrl ? () => openInVlc(streamVlcUrl) : null}
          onHeightChange={setStreamPlayerHeight}
          startAt={startAt}
          onProgress={onProgress}
          onStuck={onStuck}
          durationHint={streamProbe?.duration_s}
        />
      ) : (
        // Probing phase — soft placeholder so the player area
        // doesn't blink in/out while the probe runs.
        <div className="relative aspect-video w-full rounded-lg overflow-hidden border border-slate-800 bg-black flex items-center justify-center">
          {(row.backdrop_url || row.poster_url) && (
            <img src={row.backdrop_url || row.poster_url} alt="" className="absolute inset-0 w-full h-full object-cover opacity-30" />
          )}
          <div className="relative z-10 flex flex-col items-center gap-3">
            <div className="w-10 h-10 rounded-full border-2 border-slate-700 border-t-cyan-400 animate-spin" />
            <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-400">
              {streamTier || 'Probing…'}
            </span>
          </div>
        </div>
      )
    )}
  </div>
);

export default PlayerSection;
