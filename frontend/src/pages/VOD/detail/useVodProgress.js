import { useCallback, useEffect, useRef, useState } from 'react';
import vodService from '../../../services/vodService';

/**
 * Where you stopped (2026-11-25): reads the saved position for this title,
 * offers Resume, and saves the player's position every 15 s and on pause.
 * Backend: routes/vod/home.js (/progress), table vod_progress.
 */
const SAVE_EVERY_MS = 15 * 1000;
// A player that restarted reads near 0:00 until it reaches its spot. Once you're past
// FAR_S, a position under NEAR_S isn't saved (2026-11-26: a restart saved 0:13 over 3:25)
// unless you chose Play from start (startOver).
const NEAR_S = 15;
const FAR_S = 60;

export const timeLeft = (p) => {
  if (!p?.duration_s) return null;
  const m = Math.round(Math.max(0, p.duration_s - p.position_s) / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m} min left`;
};

/** What a player is playing, for tagging its progress: the episode for a show, else the title. */
export const progressKeyOf = (kind, id, playingEpisode) => String(kind === 'series' ? playingEpisode?.episode_stream_id ?? '' : id);

export default function useVodProgress({ kind, id, row, playingEpisode: current }) {
  // The episode last seen playing, for this title. Switching account reloads the episode list
  // with that account's ids, so the one on screen isn't in it (null) while it keeps playing;
  // its positions were dropped as another episode's (review, 2026-11-26).
  const last = useRef({ id: null, ep: null });
  if (last.current.id !== id) last.current = { id, ep: null };
  if (current) last.current.ep = current;
  const playingEpisode = current || last.current.ep;
  const [saved, setSaved] = useState(null);
  // null (no saved place) and "not asked yet" differ: autoplay waits for the answer (review, 2026-11-26).
  const [loaded, setLoaded] = useState(false);
  const lastSave = useRef(0);
  const savedRef = useRef(null);
  savedRef.current = saved;
  const farthest = useRef({ key: null, pos: 0 }); // the farthest spot of what's playing
  /** Play from start: the next positions count from 0:00. */
  const startOver = useCallback(() => { farthest.current = { key: 'start-over', pos: 0 }; }, []);
  const ctx = useRef({});
  ctx.current = { kind, id, row, playingEpisode };

  useEffect(() => {
    let alive = true;
    setSaved(null);
    setLoaded(false);
    vodService.getProgress(id)
      .then((p) => { if (alive) setSaved(p && !p.finished && p.position_s >= 30 ? p : null); })
      .catch(() => {})
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [id]);

  /**
   * The player's position; force on pause/end/leave. key: what that player was playing
   * (progressKeyOf). A position from another episode (the old one, still on screen
   * while the next loads, or saving as it closes) is dropped rather than saved under this one.
   */
  const onProgress = useCallback((position, duration, force = false, key = null) => {
    const c = ctx.current;
    if (key != null && key !== progressKeyOf(c.kind, c.id, c.playingEpisode)) return;
    const now = Date.now();
    if (!force && now - lastSave.current < SAVE_EVERY_MS) return;
    if (!Number.isFinite(position) || position < 5) return;
    const k0 = key ?? progressKeyOf(c.kind, c.id, c.playingEpisode);
    const f = farthest.current;
    if (f.key === 'start-over') farthest.current = { key: k0, pos: 0 };
    else if (f.key !== k0) {
      const s = savedRef.current;
      const mine = s && (c.kind !== 'series' || String(s.episode_id) === k0);
      farthest.current = { key: k0, pos: mine ? s.position_s : 0 };
    }
    if (position < NEAR_S && farthest.current.pos > FAR_S) return;
    farthest.current.pos = Math.max(farthest.current.pos, position);
    lastSave.current = now;
    const { kind: k, id: itemId, row: r, playingEpisode: ep } = ctx.current;
    const title = k === 'series' && ep ? `${r?.title || ''} · S${ep.seasonNumber} E${ep.episode_number}` : r?.title;
    vodService.saveProgress({
      itemId,
      position,
      duration: Number.isFinite(duration) ? duration : null,
      title,
      still: (k === 'series' && ep?.still_url) || r?.backdrop_url || r?.poster_url || null,
      episodeId: ep?.episode_stream_id ?? null,
      season: ep?.seasonNumber ?? null,
      episode: ep?.episode_number ?? null,
    }).then(() => {
      // Resume on the page then starts where you are now, not where you were when it opened.
      if (position >= 30 && ctx.current.id === itemId) {
        setSaved({ item_id: itemId, kind: k, position_s: Math.floor(position), duration_s: Number.isFinite(duration) ? duration : null, finished: false,
          episode_id: ep?.episode_stream_id ?? null, season: ep?.seasonNumber ?? null, episode: ep?.episode_number ?? null });
      }
    }).catch(() => { /* the next save tries again */ });
  }, []);

  const resumeLabel = !saved ? null
    : kind === 'series' && saved.season != null ? `Resume S${saved.season} E${saved.episode}`
      : `Resume · ${timeLeft(saved) || ''}`.replace(/ · $/, '');

  return { saved, loaded, resumeLabel, onProgress, playingEpisode, startOver };
}
