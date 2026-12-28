import { useEffect, useRef } from 'react';
import { rankSources, hostOf } from './sourceRanking';
import useReconnect from './useReconnect';

/**
 * Keeps an episode playing through a change of account (2026-11-26).
 *
 * Episodes belong to an account: switching account loads that account's own list, whose ids
 * differ. Before this, a stalled episode stopped at "Pick another copy", and picking one by
 * hand only reloaded the list. Now the same season and episode is looked up on the new
 * account and carries on from the same spot. After a stall or failure it walks the
 * accounts that play, best first, until one has the episode.
 */
export const nameOf = (s) => s?.source_nickname || hostOf(s?.source_name) || 'that account';
const label = (f) => `S${String(f.season ?? 0).padStart(2, '0')}E${String(f.number ?? 0).padStart(2, '0')}`;
const verbOf = (reason) => (reason === 'error' ? 'failed' : reason === 'starving' ? 'was running dry' : 'stalled');

export default function useEpisodeFollow({ d, kind, tried, setStartAt, setPlayNonce, setNotice }) {
  // { season, number, position, auto, reason, from }: the episode to find on the account loading now.
  const pending = useRef(null);
  const reconnect = useReconnect({ setStartAt, setPlayNonce, setNotice });

  const tryNext = (f) => {
    const next = rankSources(d.data?.sources || [], d.slots)
      .find((s) => !tried.current.has(s.source_id) && s.play_state !== 'fails' && s.health?.playable !== false);
    if (!next) {
      // Nowhere else has it: back to the account it was playing on, and reconnect there.
      pending.current = null;
      if (f.from && d.activeSourceId !== f.from.source_id) d.setActiveSourceId(f.from.source_id);
      if (f.from && reconnect(f.position, `No other working account has ${label(f)} · reconnecting to ${nameOf(f.from)}`)) return;
      setNotice({ text: `${nameOf(f.from)} keeps stalling, and no other working account has ${label(f)}.`, stuck: true });
      return;
    }
    setNotice({ text: `${nameOf(f.from)} ${verbOf(f.reason)} · looking for ${label(f)} on ${nameOf(next)}…`, busy: true });
    pending.current = f;
    d.userPickedSourceRef.current = true;
    d.setActiveSourceId(next.source_id);
  };

  /** The playing copy stalled or failed: the same episode on the next account that plays. */
  const onEpisodeStuck = (ep, position, reason) => {
    const cur = d.activeSource;
    if (!cur || !ep) {
      setNotice(`${reason === 'error' ? 'This copy failed' : 'This copy stalled'}. Pick another copy under Copies.`);
      return;
    }
    tried.current.add(cur.source_id);
    tryNext({ season: ep.seasonNumber, number: ep.episode_number, position: Math.max(0, Math.floor(position) - 3), auto: true, reason, from: cur });
  };

  /** You picked another account while an episode plays: carry on with that episode there. */
  const onPickAccount = (ep, position) => {
    pending.current = ep ? { season: ep.seasonNumber, number: ep.episode_number, position: Math.max(0, Math.floor(position) - 2), auto: false } : null;
  };

  // Once the new account's list has arrived, play the episode there, or move on.
  useEffect(() => {
    const f = pending.current;
    if (!f || kind !== 'series' || d.episodesLoading || d.seasonsFor !== d.activeSourceId) return;
    const here = d.activeSource;
    const season = d.episodesError ? null : d.seasons.find((s) => Number(s.season_number) === Number(f.season));
    const ep = (season?.episodes || []).find((e) => e.episode_stream_id && Number(e.episode_number) === Number(f.number));
    if (!ep) {
      if (f.auto) { tried.current.add(d.activeSourceId); tryNext(f); return; }
      pending.current = null;
      setNotice(`${nameOf(here)} doesn't have ${label(f)}.`);
      return;
    }
    pending.current = null;
    d.setActiveSeason(season.season_number);
    setStartAt(f.position);
    setPlayNonce((n) => n + 1);
    d.handlePlayEpisode(ep);
    if (f.auto) setNotice(`${nameOf(f.from)} ${verbOf(f.reason)}; switched to ${nameOf(here)}.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, d.seasons, d.seasonsFor, d.episodesLoading, d.episodesError, d.activeSourceId]);

  return { onEpisodeStuck, onPickAccount };
}
