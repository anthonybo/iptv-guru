import React, { useEffect, useRef, useState } from 'react';
import useVodDetail from './detail/useVodDetail';
import useVodProgress, { progressKeyOf } from './detail/useVodProgress';
import { GenreTags } from './detail/GenreTags';
import { DetailCredits, ExternalLinks } from './detail/DetailCredits';
import SourcesSection from './detail/SourcesSection';
import PlayerSection from './detail/PlayerSection';
import GuruPlayer from './detail/guru/GuruPlayer';
import QualityMenu from './detail/QualityMenu';
import { openInVlc } from './detail/externalPlayer';
import { labelForHeight, effectiveHeight } from './detail/playbackLabels';
import { copiesOf, nextEpisode, episodeLabel, cleanEpisodeTitle } from './detail/guru/fromDetail';
import SeriesEpisodes from './detail/SeriesEpisodes';
import { rankSources } from './detail/sourceRanking';
import RecentSet from './detail/recentSet';
import useEpisodeFollow, { nameOf as name } from './detail/useEpisodeFollow';
import useReconnect from './detail/useReconnect';
import Billboard from './home/Billboard';
import { DetailSkeleton } from './home/Skeletons';
import { peekAt } from './peek';
import vodService from '../../services/vodService';

/**
 * VodDetail — one movie or show (redesigned 2026-11-25 with the billboard).
 *
 *   - Billboard: backdrop, facts, plot, how many working accounts carry it,
 *     Play / Resume, Play from start, Trailer, My List
 *   - Player (when playing); for a show, seasons and episodes
 *   - Play from: every copy, best first (accounts that passed a stream test)
 *   - Genres, cast, links
 *
 * autoPlay: start playing once loaded (the billboard's Play on the home page).
 * resume: same, from where you stopped (Continue Watching, or a refresh while playing).
 * onPlaying(bool): playback started or stopped.
 * The pieces live in ./detail/ (useVodDetail has the state and playback).
 */
const ghost = 'inline-flex h-12 items-center gap-2 rounded-lg bg-[rgba(110,114,125,.55)] px-5 text-[15px] font-bold text-white backdrop-blur transition hover:bg-[rgba(110,114,125,.75)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300';

const VodDetail = ({ kind, id, onBack, onGenre, autoPlay = false, resume = false, onPlaying }) => {
  const d = useVodDetail({ kind, id });
  const row = (d.data && (kind === 'movie' ? d.data.movie : d.data.series)) || {};
  // episode: the one playing, kept through an account switch (whose list has other ids).
  const { saved, loaded: progressLoaded, resumeLabel, onProgress, startOver, playingEpisode: episode } = useVodProgress({ kind, id, row, playingEpisode: d.playingEpisode });
  const [startAt, setStartAt] = useState(0);
  // Bumped by every Play / Resume / Play from start: the player restarts at startAt even on the copy it's showing.
  const [playNonce, setPlayNonce] = useState(0);
  const [listed, setListed] = useState(false);
  const [notice, setNotice] = useState(null);
  const autoDone = useRef(false);
  const tried = useRef(new RecentSet()); // accounts whose copy stalled or failed lately (detail/recentSet.js)
  const posRef = useRef(0); // where playback is, so a switch carries on from there
  const onPlayerProgress = (position, duration, force, key) => {
    // A position near 0:00 once well into it is a restart on its way back (useVodProgress NEAR_S).
    const restarting = position < 15 && posRef.current > 60;
    if ((key == null || key === progressKeyOf(kind, id, episode)) && !restarting) posRef.current = position;
    onProgress(position, duration, force, key);
  };
  const follow = useEpisodeFollow({ d, kind, tried, setStartAt, setPlayNonce, setNotice });
  const reconnect = useReconnect({ setStartAt, setPlayNonce, setNotice });
  // The best copy not tried lately, on an account that plays.
  const nextCopy = () => rankSources(d.data?.sources || [], d.slots).find((s) => !tried.current.has(s.source_id) && s.play_state !== 'fails' && s.health?.playable !== false);
  // The player's Try again: a film moves to the next copy when there is one (the one on screen
  // just stopped); otherwise, and for a show, the copy on screen again. From where it stopped.
  const retry = () => {
    const at = Math.max(0, Math.floor(posRef.current) - 3);
    setNotice(null);
    setStartAt(at);
    const cur = d.activeSource;
    if (kind === 'movie' && cur) {
      tried.current.add(cur.source_id);
      const next = nextCopy();
      if (next) {
        setNotice(`Trying ${name(next)}…`);
        d.userPickedSourceRef.current = true;
        d.setActiveSourceId(next.source_id);
        return;
      }
    }
    setPlayNonce((n) => n + 1);
  };
  // Any switch of copy while playing (stall, your pick, the quality menu, the page's own re-pick) carries on from here.
  const carryOn = () => { if (d.streamSrc) setStartAt(Math.max(0, Math.floor(posRef.current) - 2)); };

  useEffect(() => {
    let alive = true;
    vodService.getList().then((l) => { if (alive) setListed(l.some((x) => x.id === id)); }).catch(() => {});
    autoDone.current = false;
    tried.current.clear();
    setNotice(null);
    return () => { alive = false; };
  }, [id]);

  const firstEpisode = () => {
    const s = d.seasons.find((x) => x.season_number === d.activeSeason) || d.seasons[0];
    return (s?.episodes || []).find((e) => e.episode_stream_id) || null;
  };
  // The saved episode id belongs to the account it was played on; on another account (the
  // detail page may pick one with a free slot) the same episode is found by season and number.
  const savedEpisode = () => {
    if (!saved?.episode_id && saved?.season == null) return null;
    for (const s of d.seasons) {
      const ep = (s.episodes || []).find((e) => saved.episode_id && String(e.episode_stream_id) === String(saved.episode_id));
      if (ep) return ep;
    }
    if (saved.season == null || saved.episode == null) return null;
    const s = d.seasons.find((x) => Number(x.season_number) === Number(saved.season));
    const ep = (s?.episodes || []).find((e) => e.episode_stream_id && Number(e.episode_number) === Number(saved.episode));
    return ep || null;
  };
  const canPlay = kind === 'movie' ? !!d.activeSource : d.seasons.some((s) => (s.episodes || []).length);

  /** Play, resuming where you stopped unless fromStart. */
  const play = (fromStart = false) => {
    d.setTrailerYtId(null);
    setPlayNonce((n) => n + 1);
    if (fromStart) startOver();
    if (kind === 'movie') {
      posRef.current = !fromStart && saved ? saved.position_s : 0;
      setStartAt(posRef.current);
      d.handlePlayMovie();
      return;
    }
    const resumeEp = fromStart ? null : savedEpisode();
    const ep = resumeEp || firstEpisode();
    if (!ep) return;
    posRef.current = resumeEp ? saved.position_s : 0;
    setStartAt(posRef.current);
    d.handlePlayEpisode(ep);
  };

  // The page can also change copy by itself (useVodDetail's re-pick after the details load): carry on there too.
  useEffect(() => { carryOn(); }, [d.activeSourceId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The billboard's Play and Continue Watching open this page to play right away.
  useEffect(() => {
    if (autoDone.current || !(autoPlay || resume) || !d.data || !canPlay) return;
    if (resume && !progressLoaded) return; // wait for where you stopped, or it plays from 0 and saves over it
    if (resume && kind === 'series' && saved && !savedEpisode()) return; // wait for the episodes
    autoDone.current = true;
    play(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, resume, d.data, canPlay, saved, progressLoaded, d.seasons]);

  // Playing (not a trailer) goes in the address, so a refresh resumes it (VodPage, vodUrl.js).
  const isPlaying = !!(d.streamSrc || d.streamTier) && !d.trailerYtId;
  useEffect(() => { onPlaying?.(isPlaying); }, [isPlaying, onPlaying]);

  // A copy stalled or failed: carry on from the same spot on the next copy that plays
  // (a show: the same episode on the next account that has it, useEpisodeFollow).
  const onStuck = (position, reason) => {
    const cur = d.activeSource;
    if (kind === 'series') { follow.onEpisodeStuck(episode, position, reason); return; }
    if (!cur) {
      setNotice(`${reason === 'error' ? 'This copy failed' : 'This copy stalled'}. Pick another copy under Copies.`);
      return;
    }
    tried.current.add(cur.source_id); // the account: its other files of this film come from the same server
    const next = nextCopy();
    if (!next) {
      if (reconnect(position - 3, `No other working copy · reconnecting to ${name(cur)}`)) return;
      setNotice({ text: `${name(cur)} keeps ${reason === 'error' ? 'failing' : 'stalling'}, and there's no other working copy to switch to.`, stuck: true });
      return;
    }
    setNotice(`${name(cur)} ${reason === 'error' ? 'failed' : reason === 'starving' ? 'was running dry' : 'stalled'}; switched to ${name(next)}.`);
    setStartAt(Math.max(0, Math.floor(position) - 3));
    d.userPickedSourceRef.current = true;
    d.setActiveSourceId(next.source_id);
  };

  // Plays an episode, from where you stopped in it if that's the one saved.
  const playEpisode = (ep) => {
    posRef.current = saved && String(ep.episode_stream_id) === String(saved.episode_id) ? saved.position_s : 0;
    setStartAt(posRef.current);
    setPlayNonce((n) => n + 1);
    d.handlePlayEpisode(ep);
  };
  const pickAccount = (sid) => { carryOn(); if (kind === 'series' && d.streamSrc) follow.onPickAccount(episode, posRef.current); d.setActiveSourceId(sid); };

  const toggleList = async () => {
    const next = !listed;
    setListed(next);
    try { await vodService.setListed(id, next); } catch (_) { setListed(!next); }
  };

  if (d.loading) {
    return <DetailSkeleton peek={peekAt(id)}><div className="absolute left-4 top-16 z-[4] sm:left-8"><BackLink onBack={onBack} /></div></DetailSkeleton>;
  }
  if (d.error) {
    return (
      <div className="px-10 pb-20 pt-28">
        <BackLink onBack={onBack} />
        <p className="mt-4 max-w-xl rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-[13px] text-rose-200">{d.error}</p>
      </div>
    );
  }
  if (!d.data) return null;

  const sources = d.data.sources || [];
  const working = new Set(sources.filter((s) => s.play_state === 'works').map((s) => s.source_id)).size;
  const activeSeasonRow = d.seasons.find((s) => s.season_number === d.activeSeason) || null;
  const item = { ...row, rating: row.rating_tmdb ?? row.rating_imdb, working, overview: row.overview || (d.enriching ? 'Getting details…' : null) };

  return (
    <div className="relative pb-20">
      <Billboard
        tall
        item={item}
        playLabel={resumeLabel || 'Play'}
        onPlay={canPlay ? () => play(false) : null}
        extra={(
          <>
            {resumeLabel && <button type="button" onClick={() => play(true)} className={ghost}>Play from start</button>}
            {row.trailer_youtube_id && (
              <button type="button" onClick={() => { d.setStreamSrc(null); d.setTrailerYtId(row.trailer_youtube_id); }} className={ghost}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4" aria-hidden="true"><rect x="3" y="6" width="14" height="12" rx="2" /><path d="M17 9l4-2v10l-4-2" /></svg>
                Trailer
              </button>
            )}
            <button type="button" onClick={toggleList} aria-pressed={listed} className={ghost}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-4 w-4" aria-hidden="true"><path d={listed ? 'M20 6 9 17l-5-5' : 'M12 5v14M5 12h14'} /></svg>
              My List
            </button>
          </>
        )}
      />
      <div className="absolute left-4 top-16 z-[4] sm:left-8"><BackLink onBack={onBack} /></div>
      {(d.streamSrc || d.streamTier) && !d.trailerYtId && (() => {
        const playingSeason = kind === 'series' && episode ? d.seasons.find((x) => Number(x.season_number) === Number(episode.seasonNumber)) : null;
        const upNext = kind === 'series' ? nextEpisode(d.seasons, episode) : null;
        const height = d.qualityHeight || d.streamPlayerHeight || effectiveHeight(d.streamProbe?.height, d.streamProbe?.width);
        return (
          <GuruPlayer
            src={d.streamSrc}
            poster={row.backdrop_url || row.poster_url}
            probing={d.streamTier && !d.streamSrc ? 'Finding a copy that plays…' : null}
            startAt={startAt}
            restartKey={playNonce}
            progressKey={progressKeyOf(kind, id, episode)}
            onProgress={onPlayerProgress}
            onStuck={onStuck}
            onHeightChange={d.setStreamPlayerHeight}
            durationHint={d.streamProbe?.duration_s}
            onVlc={d.streamVlcUrl ? () => openInVlc(d.streamVlcUrl) : null}
            title={row.title}
            subtitle={kind === 'series' && episode ? episodeLabel(episode, row.title) : null}
            account={d.activeSource ? { name: name(d.activeSource), detail: [labelForHeight(height), /\/transmux\//.test(d.streamSrc || '') ? 'converted' : 'direct'].filter(Boolean).join(' · ') } : null}
            copies={copiesOf(sources, d.activeSourceId, d.slots)}
            onPickCopy={pickAccount}
            episodes={playingSeason ? {
              heading: `Season ${playingSeason.season_number}`,
              items: (playingSeason.episodes || []).filter((e) => e.episode_stream_id).map((e) => ({
                id: e.episode_stream_id,
                number: e.episode_number,
                title: cleanEpisodeTitle(e.title, row.title) || `Episode ${e.episode_number}`,
                sub: e.runtime_secs ? `${Math.round(e.runtime_secs / 60)} min` : '',
                current: e.episode_stream_id === d.playingEpisodeStreamId,
                onPlay: () => playEpisode(e),
              })),
            } : null}
            next={upNext ? { label: episodeLabel(upNext, row.title), onPlay: () => playEpisode(upNext) } : null}
            notice={notice ? (typeof notice === 'string' ? { text: notice } : notice) : null}
            quality={d.streamSrc ? <QualityMenu sourceHeight={d.streamProbe?.height || null} qualityHeight={d.qualityHeight} onChange={(h) => { carryOn(); d.handleQualityChange(h); }} /> : null}
            onRetry={retry}
            onClose={d.stopPlayback}
          />
        );
      })()}

      <div className="relative z-[3] mx-auto max-w-[1400px] space-y-8 px-6 sm:px-10">
        {notice && (
          <p role="status" className="flex items-center gap-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-[13.5px] text-amber-100">
            <span className="flex-1">{notice.text ?? notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-[12.5px] font-semibold text-amber-200/80 hover:text-amber-100">Dismiss</button>
          </p>
        )}
        {d.trailerYtId && (
          <PlayerSection playerSectionRef={d.playerSectionRef} trailerYtId={d.trailerYtId} setTrailerYtId={d.setTrailerYtId} />
        )}

        {kind === 'series' && (
          <SeriesEpisodes
            episodesLoading={d.episodesLoading}
            episodesError={d.episodesError}
            seasons={d.seasons}
            activeSeason={d.activeSeason}
            setActiveSeason={d.setActiveSeason}
            activeSeasonRow={activeSeasonRow}
            playingEpisodeStreamId={d.playingEpisodeStreamId}
            handlePlayEpisode={playEpisode}
          />
        )}

        {sources.length > 0 && (
          <SourcesSection
            sources={d.slots ? sources.map((s) => ({ ...s, slot: d.slots[s.source_id] })) : sources}
            activeSourceId={d.activeSourceId}
            setActiveSourceId={pickAccount}
            userPickedSourceRef={d.userPickedSourceRef}
            sourcesExpanded={d.sourcesExpanded}
            setSourcesExpanded={d.setSourcesExpanded}
          />
        )}

        <div className="max-w-[900px] space-y-4">
          <GenreTags kind={kind} row={row} data={d.data} onGenre={onGenre} />
          {(row.director || (Array.isArray(row.cast_json) && row.cast_json.length > 0)) && <DetailCredits row={row} />}
          <ExternalLinks row={row} />
        </div>
      </div>
    </div>
  );
};

function BackLink({ onBack }) {
  return (
    <button type="button" onClick={onBack} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-black/40 px-3 text-[13.5px] font-semibold text-white/85 backdrop-blur transition hover:bg-black/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-4 w-4" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
      Back
    </button>
  );
}

export default VodDetail;
