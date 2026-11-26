import { useCallback, useEffect, useRef, useState } from 'react';
import vodService from '../../../services/vodService';

/**
 * Where you stopped (2026-11-25): reads the saved position for this title,
 * offers Resume, and saves the player's position every 15 s and on pause.
 * Backend: routes/vod/home.js (/progress), table vod_progress.
 */
const SAVE_EVERY_MS = 15 * 1000;

export const timeLeft = (p) => {
  if (!p?.duration_s) return null;
  const m = Math.round(Math.max(0, p.duration_s - p.position_s) / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m left` : `${m} min left`;
};

export default function useVodProgress({ kind, id, row, playingEpisode }) {
  const [saved, setSaved] = useState(null);
  const lastSave = useRef(0);
  const ctx = useRef({});
  ctx.current = { kind, id, row, playingEpisode };

  useEffect(() => {
    let alive = true;
    setSaved(null);
    vodService.getProgress(id).then((p) => { if (alive) setSaved(p && !p.finished && p.position_s >= 30 ? p : null); }).catch(() => {});
    return () => { alive = false; };
  }, [id]);

  /** The player's position; force on pause/end/leave. */
  const onProgress = useCallback((position, duration, force = false) => {
    const now = Date.now();
    if (!force && now - lastSave.current < SAVE_EVERY_MS) return;
    if (!Number.isFinite(position) || position < 5) return;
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
    }).catch(() => { /* the next save tries again */ });
  }, []);

  const resumeLabel = !saved ? null
    : kind === 'series' && saved.season != null ? `Resume S${saved.season} E${saved.episode}`
      : `Resume · ${timeLeft(saved) || ''}`.replace(/ · $/, '');

  return { saved, resumeLabel, onProgress };
}
