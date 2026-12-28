import { useEffect, useMemo, useRef, useState } from 'react';
import vodService from '../../../services/vodService';
import { pickPlaybackTier, browserCapabilities } from '../../../utils/browserCapabilities';
import { CONTAINER_PLAYABILITY, pickPlayableSource, rankSources } from './sourceRanking';
import { buildAbsoluteUrl } from './externalPlayer';
import { formatTierLabel } from './playbackLabels';

/**
 * useVodDetail — all state, effects and playback handlers for the VOD
 * detail page (moved out of VodDetail.jsx; effect order unchanged).
 */
const useVodDetail = ({ kind, id }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [activeSourceId, setActiveSourceId] = useState(null);
  // Set when the user explicitly picks a source from the SourceCard
  // list. Tells the self-correcting effect to back off — otherwise it
  // snaps back to a .mp4 the moment the user tries to test a .ts/.flv
  // source, and they can never reach the mpegts.js path.
  const userPickedSourceRef = useRef(false);
  const [playingEpisodeStreamId, setPlayingEpisodeStreamId] = useState(null);
  const [streamSrc, setStreamSrc] = useState(null);
  const playSeq = useRef(0); // see startPlayback
  const streamSrcRef = useRef(null);
  streamSrcRef.current = streamSrc;
  // Human-readable label for the current playback tier — shown as a
  // small chip on the player so the user can see "transmux: ts → fMP4"
  // without opening devtools. Set by handlePlayMovie/Episode.
  const [streamTier, setStreamTier] = useState(null);
  const [streamVlcUrl, setStreamVlcUrl] = useState(null);
  // Width/height from the most recent probe — used to populate the
  // resolution chip on the player and the quality-selector menu (no
  // point offering 1080p if the source itself is 480p).
  const [streamProbe, setStreamProbe] = useState(null);
  // Forced output height (null = source). When set, the next call to
  // startPlayback wires it into the transmux URL → ffmpeg scales the
  // re-encode down to that height.
  const [qualityHeight, setQualityHeight] = useState(null);
  // Live videoHeight from the <video> element — the most accurate
  // signal of what's actually rendering. Falls back to the probe's
  // source height before metadata loads.
  const [streamPlayerHeight, setStreamPlayerHeight] = useState(null);
  const [trailerYtId, setTrailerYtId] = useState(null);
  // True while we're firing an on-demand enrichment for this row.
  const [enriching, setEnriching] = useState(false);
  const enrichTriedRef = useRef(false);
  // Player area — used to scroll back to it when playback starts so
  // a user scrolled down the episode list isn't left wondering
  // whether their click did anything.
  const playerSectionRef = useRef(null);
  // Series-only state
  const [episodesLoading, setEpisodesLoading] = useState(false);
  const [episodesError, setEpisodesError] = useState(null);
  const [seasons, setSeasons] = useState([]);
  // The account the episode list above came from: a switch of account shows the old list until the new one arrives.
  const [seasonsFor, setSeasonsFor] = useState(null);
  const [activeSeason, setActiveSeason] = useState(null);

  // Collapse/expand the per-source list. Default collapsed so the
  // "Big Cats 24/7 has 13 sources" case doesn't push the episode list
  // way off-screen; the user only needs the list when their active
  // source dies or they want to try a different account.
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  // Free connection slots on the accounts carrying this title (2026-11-26).
  const [slots, setSlots] = useState(null);

  // Ask the top copies' accounts whether they have a free slot, then re-pick if nothing
  // is playing and you haven't chosen: a shared account full with other people froze playback.
  useEffect(() => {
    if (!data) return undefined;
    let alive = true;
    setSlots(null);
    const ids = [...new Set(rankSources(data.sources || []).filter((s) => s.play_state !== 'fails').map((s) => s.source_id))].slice(0, 12);
    if (!ids.length) return undefined;
    vodService.getSlots(ids).then((sl) => {
      if (!alive) return;
      setSlots(sl);
      if (userPickedSourceRef.current || streamSrcRef.current) return;
      const best = pickPlayableSource(data.sources || [], sl);
      if (best) setActiveSourceId(best.source_id);
    }).catch(() => { /* ranking just goes without it */ });
    return () => { alive = false; };
  }, [data]);

  // Initial fetch — single canonical row + sources list.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    enrichTriedRef.current = false;
    // Each new movie/series page starts fresh — let the auto-picker
    // pick a playable default until the user overrides.
    userPickedSourceRef.current = false;
    const fetcher = kind === 'movie' ? vodService.getMovie : vodService.getSeries;
    fetcher(id)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        // Prefer a browser-playable container for the default source
        // (.mp4 > .mkv > everything else). Picking the first row by
        // added_at means we frequently land on a .ts CAM rip that
        // Chrome's <video> can't decode — the user sees the poster at
        // 0:00 and assumes the player is broken.
        const sources = d.sources || [];
        const playable = pickPlayableSource(sources);
        if (playable) setActiveSourceId(playable.source_id);
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e.response?.data?.error || e.message);
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [kind, id]);

  // Self-correcting source pick: when the data loads (or changes
  // after enrichment), make sure the active source isn't one Chrome
  // can't decode — if it is, and there's a playable alternative,
  // switch to it. Belt-and-suspenders for the initial pick above,
  // since React fast-refresh and component re-mounts can leave a
  // stale activeSourceId pointing at a .ts/.avi source.
  useEffect(() => {
    if (!data) return;
    // Once the user has manually picked a source, stop second-guessing
    // them — even if it's a .ts that we'd normally avoid. mpegts.js
    // will handle it. Without this guard the user can never reach a
    // .ts source because we snap right back to .mp4 on every click.
    if (userPickedSourceRef.current) return;
    const sources = data.sources || [];
    if (!sources.length) return;
    const current = sources.find((s) => s.source_id === activeSourceId);
    if (current) {
      const ext = String(current.container_extension || '').toLowerCase();
      const info = CONTAINER_PLAYABILITY[ext];
      // Only override when the active source is EXPLICITLY known to
      // need software demuxing (.ts/.avi/.mpg/.flv = "bad" tone).
      // Even though mpegts.js handles .ts, .mp4 is cheaper at startup
      // so it's still the better default. Unknown / mixed pass through.
      if (!info || info.tone !== 'bad') return;
    }
    const playable = pickPlayableSource(sources, slots);
    if (playable && playable.source_id !== activeSourceId) {
      setActiveSourceId(playable.source_id);
    }
  }, [data, activeSourceId]);

  // On-demand enrichment: when the detail loads and the row hasn't
  // been enriched yet, kick off the lookup immediately instead of
  // making the user wait for the background worker's turn. Re-fetch
  // the detail once enrichment completes to swap in the rich data.
  useEffect(() => {
    if (loading || !data) return undefined;
    const row = (kind === 'movie' ? data.movie : data.series) || {};
    if (row.enriched_at) return undefined;
    if (enrichTriedRef.current) return undefined;
    enrichTriedRef.current = true;
    let cancelled = false;
    setEnriching(true);
    const enricher = kind === 'movie' ? vodService.enrichMovie : vodService.enrichSeries;
    enricher(id)
      .then((res) => {
        if (cancelled || !res?.ok) {
          if (!cancelled) setEnriching(false);
          return;
        }
        // Re-fetch the detail to get the enriched fields.
        const fetcher = kind === 'movie' ? vodService.getMovie : vodService.getSeries;
        return fetcher(id).then((d2) => {
          if (cancelled) return;
          setData(d2);
          setEnriching(false);
        });
      })
      .catch(() => { if (!cancelled) setEnriching(false); });
    return () => { cancelled = true; };
  }, [loading, data, kind, id]);

  // Scroll-back-to-player when playback starts. Without this, a user
  // scrolled down into the episode list clicks Play and the video
  // mounts at the top of the page with no visual feedback at the
  // click point — they have no idea anything happened. This is the
  // pattern Plex / Jellyfin use; Netflix-style modal takeovers are
  // a larger UX shift we can layer in later if needed.
  useEffect(() => {
    if (!streamSrc && !trailerYtId) return;
    if (!playerSectionRef.current) return;
    playerSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [streamSrc, trailerYtId]);

  // Series episode lazy-fetch when the active source changes.
  useEffect(() => {
    if (kind !== 'series' || !data || !activeSourceId) return undefined;
    let cancelled = false;
    setEpisodesLoading(true);
    setEpisodesError(null);
    const from = activeSourceId;
    vodService.getSeriesEpisodes(id, { sourceId: from })
      .then((d) => {
        if (cancelled) return;
        const list = d.seasons || [];
        setSeasons(list);
        setSeasonsFor(from);
        if (list.length > 0) setActiveSeason(list[0].season_number);
        setEpisodesLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setEpisodesError(e.response?.data?.error || e.message);
        setSeasonsFor(from);
        setEpisodesLoading(false);
      });
    return () => { cancelled = true; };
  }, [kind, id, activeSourceId, data]);

  const activeSource = useMemo(() => {
    if (!data) return null;
    return (data.sources || []).find((s) => s.source_id === activeSourceId) || (data.sources || [])[0] || null;
  }, [data, activeSourceId]);

  // Resolve the playing episode object (with its season number) so
  // the "Now Playing" pill can show S01E03 · Episode Title context.
  const playingEpisode = useMemo(() => {
    if (!playingEpisodeStreamId) return null;
    for (const season of seasons) {
      const ep = (season.episodes || []).find((e) => e.episode_stream_id === playingEpisodeStreamId);
      if (ep) return { ...ep, seasonNumber: season.season_number };
    }
    return null;
  }, [playingEpisodeStreamId, seasons]);

  /**
   * Resolve a playback URL through the probe → tier-pick flow.
   *
   * Three states drive the player:
   *   - streamSrc    — the URL <video> loads (direct or transmux)
   *   - streamTier   — short label rendered as a chip on the player
   *   - streamVlcUrl — absolute proxy URL handed to "Open in VLC"
   *                    when playback fails (or via an explicit button)
   *
   * Probing is fire-and-forget from the caller's perspective: while it
   * runs we optimistically set the direct URL so the user sees PLAY
   * react immediately, then upgrade to the transmux URL once the
   * probe + tier-pick complete. For .mp4-with-h264 (the 60% case)
   * the probe lands on `direct` and nothing changes.
   */
  // overrideHeight: when provided, takes precedence over the
  // `qualityHeight` state — used by handleQualityChange to avoid
  // reading its own stale closure right after setQualityHeight(...).
  // quiet (2026-11-26): a switch mid-playback. Skip the optimistic direct URL and the
  // "probing" placeholder, so the player only sees the final URL once (HandoffPlayer keeps
  // the old copy playing meanwhile).
  // Only the latest call may set the stream: a slow probe for an earlier choice (an
  // automatic switch, a quick episode click) must not land over a newer one (review, 2026-11-26).
  const startPlayback = async (kindLocal, streamId, containerExt, overrideHeight, { quiet = false } = {}) => {
    if (!streamId) return;
    playSeq.current += 1;
    const seq = playSeq.current;
    setTrailerYtId(null);
    const directBuilder = kindLocal === 'movie'
      ? vodService.buildMovieStreamUrl
      : vodService.buildEpisodeStreamUrl;

    // Optimistic direct mount only when the container is plausibly
    // browser-native given THIS browser's capabilities. mp4/m4v/mov
    // are universal; mkv only works on Chrome. For anything else (.ts
    // / .avi / unknown) we wait for the probe before setting src —
    // otherwise the <video> hits a decode error and flashes a red
    // overlay before the probe upgrades the URL.
    const ext = String(containerExt || '').toLowerCase();
    const caps = browserCapabilities();
    const canTryDirect = ext === 'mp4' || ext === 'm4v' || ext === 'mov' ||
                         (ext === 'mkv' && caps.canMkv);
    if (quiet) {
      // keep what's playing until the final URL is known
    } else if (canTryDirect) {
      setStreamSrc(directBuilder(streamId));
      setStreamTier(null);
    } else {
      // Clear stream + show a soft "probing" label so the player area
      // doesn't disappear (jarring), but no video element mounts yet.
      setStreamSrc(null);
      setStreamTier('PROBING…');
    }
    setStreamVlcUrl(buildAbsoluteUrl(directBuilder(streamId)));

    try {
      // overrideHeight defaults to undefined; treat that as "use the
      // current state". null is a meaningful caller intent ("Source —
      // no forced height") and must override the state.
      const effectiveHeight = overrideHeight === undefined ? qualityHeight : overrideHeight;
      const decision = await vodService.buildPlaybackUrl(
        kindLocal,
        streamId,
        containerExt,
        pickPlaybackTier,
        { height: effectiveHeight || 0 }
      );
      if (seq !== playSeq.current) return;
      setStreamSrc(decision.url);
      setStreamTier(formatTierLabel(decision));
      setStreamProbe(decision.probe || null);
      setStreamVlcUrl(buildAbsoluteUrl(directBuilder(streamId)));
    } catch (e) {
      if (seq !== playSeq.current) return;
      // Probe failed — fall back to direct so something plays, and
      // let the <video> surface its own error if the codec doesn't
      // work.
      setStreamSrc(directBuilder(streamId));
      setStreamTier('DIRECT (probe failed)');
      setStreamProbe(null);
    }
  };

  // Quality switch — user picked a different output height. Track
  // current playing (movie or episode) and rebuild the playback URL.
  // We pass newHeight through to startPlayback as the override so it
  // doesn't read the stale `qualityHeight` state from its closure.
  const handleQualityChange = (newHeight) => {
    setQualityHeight(newHeight);
    // While playing, quietly: the current picture stays until the new one is ready (HandoffPlayer).
    const quiet = !!streamSrc;
    if (kind === 'movie' && activeSource) {
      startPlayback('movie', activeSource.movie_stream_id, activeSource.container_extension, newHeight, { quiet });
    } else if (kind === 'series' && playingEpisode) {
      startPlayback('episode', playingEpisode.episode_stream_id, playingEpisode.container_extension, newHeight, { quiet });
    }
  };

  // Reset quality override when the user navigates between movies or
  // picks a different source/episode — the previous override may not
  // make sense for the new source (different resolution).
  useEffect(() => { setQualityHeight(null); }, [id, kind]);

  const handlePlayMovie = () => {
    if (!activeSource) return;
    startPlayback('movie', activeSource.movie_stream_id, activeSource.container_extension);
  };

  // Mid-playback source switch: when the user is already watching and
  // picks a different account from the SourceCard list, rerun the
  // probe + tier pick for the new source. Without this the URL stays
  // pinned to whatever source was active at the initial PLAY click.
  useEffect(() => {
    if (kind !== 'movie' || !streamSrc || !activeSource) return;
    startPlayback('movie', activeSource.movie_stream_id, activeSource.container_extension, undefined, { quiet: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSource?.movie_stream_id]);

  // The player's Back / Esc: stops playing (a probe still under way is dropped too).
  const stopPlayback = () => {
    playSeq.current += 1;
    setStreamSrc(null);
    setStreamTier(null);
    setStreamProbe(null);
    setPlayingEpisodeStreamId(null);
  };

  const handlePlayEpisode = (episode) => {
    if (!episode.episode_stream_id) return;
    setPlayingEpisodeStreamId(episode.episode_stream_id);
    startPlayback('episode', episode.episode_stream_id, episode.container_extension);
  };

  return {
    slots,
    loading,
    error,
    data,
    activeSourceId,
    setActiveSourceId,
    userPickedSourceRef,
    playingEpisodeStreamId,
    streamSrc,
    setStreamSrc,
    streamTier,
    streamVlcUrl,
    streamProbe,
    qualityHeight,
    streamPlayerHeight,
    setStreamPlayerHeight,
    trailerYtId,
    setTrailerYtId,
    enriching,
    playerSectionRef,
    episodesLoading,
    episodesError,
    seasons,
    seasonsFor,
    activeSeason,
    setActiveSeason,
    sourcesExpanded,
    setSourcesExpanded,
    activeSource,
    playingEpisode,
    handleQualityChange,
    handlePlayMovie,
    handlePlayEpisode,
    stopPlayback
  };
};

export default useVodDetail;
