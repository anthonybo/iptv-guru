import { stateOf } from './CopiesPanel';
import { hostOf } from '../sourceRanking';

// What the Guru player shows, from the title page's data (2026-11-26).

export const nameOf = (s) => s?.source_nickname || hostOf(s?.source_name) || 'that account';

/**
 * Providers name episodes "North Woods Law - S01E03 - Off Roadin'": the show and the number
 * are shown already, so only the episode's own name is kept. A title that is nothing but
 * those stays as it is.
 */
export function cleanEpisodeTitle(title, show) {
  const t = String(title || '').trim();
  if (!t) return t;
  let out = t.replace(/^.*?\bS\d{1,2}\s*E\d{1,3}\b\s*[-–—:·|]?\s*/i, '');
  if (out === t && show) {
    const lead = `${show} - `;
    if (t.toLowerCase().startsWith(lead.toLowerCase())) out = t.slice(lead.length);
  }
  return out.trim() || t;
}

export const episodeLabel = (ep, show) => {
  const name = cleanEpisodeTitle(ep?.title, show) || `Episode ${ep?.episode_number}`;
  return `S${ep?.seasonNumber ?? '?'}:E${ep?.episode_number ?? '?'} · ${name}`;
};

/** One entry per account (an account's other files of a title come from the same server). */
export function copiesOf(sources, activeSourceId, slots) {
  const seen = new Set();
  const out = [];
  for (const s of sources || []) {
    if (seen.has(s.source_id)) continue;
    seen.add(s.source_id);
    const slot = slots?.[s.source_id]?.state;
    out.push({
      id: s.source_id,
      name: nameOf(s),
      state: stateOf(s.play_state),
      stale: s.play_state !== 'works' && s.play_state !== 'fails' && Number.isFinite(s.test_ms),
      current: s.source_id === activeSourceId,
      detail: [
        s.container_extension ? String(s.container_extension).toUpperCase() : null,
        // An "untested" account with a time passed a test long ago: that time says little now.
        Number.isFinite(s.test_ms) && s.play_state !== 'untested' && s.play_state ? `started in ${(s.test_ms / 1000).toFixed(1)} s` : null,
        slot === 'full' ? 'all connections in use' : null,
      ].filter(Boolean).join(' · '),
    });
  }
  // Accounts on the same server read alike ("proxpanel.cc:8080" three times): their number tells them apart.
  const count = new Map();
  out.forEach((c) => count.set(c.name, (count.get(c.name) || 0) + 1));
  out.forEach((c) => { if (count.get(c.name) > 1) c.name = `${c.name} · #${c.id}`; });
  // Playing first, then the ones that passed a test, untested, failed.
  const rank = { works: 0, untested: 1, fails: 2 };
  return out.sort((a, b) => (b.current - a.current) || rank[a.state] - rank[b.state]);
}

/** The episode after the one playing: the next in its season, else the first of the next season. */
export function nextEpisode(seasons, playing) {
  if (!playing) return null;
  const all = [];
  [...(seasons || [])]
    .sort((a, b) => Number(a.season_number) - Number(b.season_number))
    .forEach((s) => [...(s.episodes || [])]
      .sort((a, b) => Number(a.episode_number) - Number(b.episode_number))
      .forEach((e) => all.push({ ...e, seasonNumber: s.season_number })));
  const i = all.findIndex((e) => Number(e.seasonNumber) === Number(playing.seasonNumber) && Number(e.episode_number) === Number(playing.episode_number));
  if (i < 0) return null;
  return all.slice(i + 1).find((e) => e.episode_stream_id) || null;
}
