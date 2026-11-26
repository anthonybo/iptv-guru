import React from 'react';

const SeasonTabs = ({ seasons, activeSeason, onPickSeason }) => (
  <div className="flex items-center gap-1 overflow-x-auto pb-1 [scrollbar-width:thin]">
    {seasons.map((s) => (
      <button
        key={s.season_number}
        type="button"
        onClick={() => onPickSeason(s.season_number)}
        className={`flex-shrink-0 h-8 px-3 rounded-md border font-mono text-[11px] font-bold uppercase tracking-[0.16em] transition ${
          activeSeason === s.season_number
            ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
            : 'border-slate-800 bg-slate-900/40 text-slate-400 hover:text-slate-200 hover:border-slate-700'
        }`}
      >
        S{String(s.season_number).padStart(2, '0')}
        <span className="ml-1.5 font-normal text-slate-500 tabular-nums">{s.episodes.length}</span>
      </button>
    ))}
  </div>
);

const EpisodeRow = ({ episode, onPlay, playing }) => (
  <button
    type="button"
    onClick={() => onPlay(episode)}
    className={`group/ep w-full flex items-stretch gap-3 p-2 rounded-md border transition text-left ${
      playing
        ? 'border-cyan-500/40 bg-cyan-500/[0.08]'
        : 'border-slate-800 bg-slate-900/40 hover:border-slate-700 hover:bg-slate-900/60'
    }`}
  >
    <div className="flex-shrink-0 w-32 aspect-video rounded overflow-hidden bg-slate-950 border border-slate-800 relative">
      {episode.still_url ? (
        <img src={episode.still_url} alt="" className="w-full h-full object-cover"
             onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-slate-700">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-6 h-6">
            <polygon points="10 8 16 12 10 16 10 8" />
          </svg>
        </div>
      )}
      <span className="absolute top-1 left-1 font-mono text-[9px] font-bold uppercase tracking-[0.14em] px-1 py-0.5 rounded bg-slate-950/80 text-slate-300">
        E{String(episode.episode_number || 0).padStart(2, '0')}
      </span>
    </div>
    <div className="flex-1 min-w-0 py-0.5">
      <div className="text-[13px] font-semibold text-slate-100 truncate group-hover/ep:text-cyan-200 transition">
        {episode.title || `Episode ${episode.episode_number}`}
      </div>
      {episode.overview && (
        <div className="mt-1 text-[11.5px] text-slate-400 line-clamp-2 leading-relaxed">
          {episode.overview}
        </div>
      )}
      {episode.runtime_secs && (
        <div className="mt-1 font-mono text-[10px] tabular-nums text-slate-600">
          {Math.round(episode.runtime_secs / 60)} min
        </div>
      )}
    </div>
  </button>
);

// SERIES — seasons + episodes
const SeriesEpisodes = ({
  episodesLoading,
  episodesError,
  seasons,
  activeSeason,
  setActiveSeason,
  activeSeasonRow,
  playingEpisodeStreamId,
  handlePlayEpisode
}) => (
  <div className="mt-8 space-y-3">
    <h2 className="font-mono text-[11px] font-bold uppercase tracking-[0.22em] text-slate-300">
      Episodes
    </h2>
    {episodesLoading ? (
      <div className="py-10 text-center font-mono text-[11px] uppercase tracking-[0.22em] text-slate-600">
        Loading episodes from provider…
      </div>
    ) : episodesError ? (
      <div className="px-3 py-2 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 font-mono text-[11px]">
        {episodesError}
      </div>
    ) : seasons.length === 0 ? (
      <div className="py-6 font-mono text-[11px] uppercase tracking-[0.22em] text-slate-600 text-center">
        No episodes returned by provider
      </div>
    ) : (
      <>
        <SeasonTabs
          seasons={seasons}
          activeSeason={activeSeason}
          onPickSeason={setActiveSeason}
        />
        {activeSeasonRow && (
          <div className="space-y-2 mt-2">
            {activeSeasonRow.episodes.map((ep) => (
              <EpisodeRow
                key={ep.episode_stream_id || `${ep.episode_number}-${ep.provider_episode_id}`}
                episode={ep}
                playing={ep.episode_stream_id === playingEpisodeStreamId}
                onPlay={handlePlayEpisode}
              />
            ))}
          </div>
        )}
      </>
    )}
  </div>
);

export { SeasonTabs, EpisodeRow };
export default SeriesEpisodes;
