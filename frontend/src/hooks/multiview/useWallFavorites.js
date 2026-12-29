import { useCallback, useMemo } from 'react';
import { showToast } from '../../components/Toast';
import { addToMultiview } from '../../utils/multiviewManager';

/** Favorites on the wall: IPTV and YouTube ones are kept in separate lists on the server. */
export default function useWallFavorites({
  streams, favorites, isFavorite, toggleFavorite, removeFavorite, bumpPlayed, ytFavs
}) {
  // Favorite a currently-playing tile.
  //
  // YouTube tiles route through youtube_favorites (separate table —
  // see migration 037). The IPTV favorites table requires a real
  // (source_id, channel_id) tuple, which YouTube tiles don't have
  // (they carry sourceId=0 as a sentinel). Keeping the two domains
  // separate avoids polluting IPTV favorites with YouTube rows.
  const handleToggleTileFavorite = useCallback(async (stream) => {
    if (stream?.sourceType === 'youtube') {
      const channelId = stream.id;
      const existing = ytFavs.favorites.find((f) => f.channelId === channelId);
      if (existing) {
        await ytFavs.removeFavorite(existing.id);
        showToast(`Removed "${stream.name}" from favorites`, 'success');
      } else {
        const added = await ytFavs.addFavorite({
          channelId,
          name: stream.name,
          handle: stream.ytHandle || null,
          avatarUrl: stream.logo || null,
          channelUrl: stream.url || null
        });
        if (added) showToast(`Saved "${stream.name}" to favorites`, 'success');
        else showToast(`Failed to save "${stream.name}"`, 'error');
      }
      return;
    }

    const wasFavorited = isFavorite(stream.sourceId, stream.id);
    const result = await toggleFavorite(stream);
    if (!result.ok) {
      const verb = wasFavorited ? 'remove from favorites' : 'save to favorites';
      showToast(`Failed to ${verb}: ${result.error || 'unknown error'}`, 'error');
      return;
    }
    showToast(
      wasFavorited
        ? `Removed "${stream.name}" from favorites`
        : `Saved "${stream.name}" to favorites`,
      'success'
    );
  }, [isFavorite, toggleFavorite, ytFavs]);

  // Play a favorite chip — fast-path: if already on screen, surface a
  // toast (no duplicate tiles); otherwise addToMultiview and bump
  // played-count for future "recent" sort.
  //
  // YouTube favorites route through the same addToMultiview path but
  // skip bumpPlayed (which targets the IPTV favorites table). The fav
  // object carries the full normalised shape already — see
  // mergedFavorites below for the merge.
  const handlePlayFavorite = useCallback(async (fav) => {
    const alreadyOnScreen = streams.some(
      (s) => s.id === fav.channelId && s.sourceId === fav.sourceId
    );
    if (alreadyOnScreen) {
      showToast(`"${fav.name}" is already on screen`, 'info');
      return false;
    }
    const channel = {
      id: fav.channelId,
      sourceId: fav.sourceId,
      name: fav.name,
      logo: fav.logo,
      url: fav.url,
      sourceType: fav.sourceType,
      sourceUrl: fav.sourceUrl,
      sourceUsername: fav.sourceUsername,
      sourcePassword: fav.sourcePassword,
      sourceMac: fav.sourceMac,
      sourceName: fav.sourceName,
      ytHandle: fav.ytHandle,
      searchQuery: fav.name
    };
    const ok = await addToMultiview(channel);
    if (ok) {
      window.dispatchEvent(new Event('multiviewUpdate'));
      if (fav.sourceType !== 'youtube') bumpPlayed(fav.id);
      showToast(`Added "${fav.name}" to Multi-View`, 'success');
      return true;
    }
    showToast(`Failed to add "${fav.name}"`, 'error');
    return false;
  }, [streams, bumpPlayed]);

  // Merge IPTV + YouTube favorites into a single list for the topbar
  // strip. YouTube favorites carry sourceType='youtube' and a string
  // id prefixed with 'yt:' so React keys don't collide with the
  // numeric IPTV favorite ids.
  const mergedFavorites = useMemo(() => {
    const yt = (ytFavs.favorites || []).map((f) => ({
      id: `yt:${f.id}`,
      sourceId: 0,
      channelId: f.channelId,
      name: f.customName || f.name,
      logo: f.avatarUrl || null,
      url: f.channelUrl || null,
      sourceType: 'youtube',
      sourceName: 'YouTube',
      sourceUrl: f.channelUrl || null,
      ytHandle: f.handle || null,
      // Position is shared with the IPTV preset positions so the rail
      // sort can interleave YT and IPTV favorites correctly. Backend's
      // /api/favorites/order PATCH stamps both tables in lockstep.
      position: f.position ?? 0
    }));
    return [...favorites, ...yt];
  }, [favorites, ytFavs.favorites]);

  // Remove handler that knows about both tables. The strip passes a
  // raw favorite id; YouTube ids carry the 'yt:' prefix so we can
  // route correctly. IPTV ids stay numeric.
  const handleRemoveFavoriteSmart = useCallback(async (id) => {
    if (typeof id === 'string' && id.startsWith('yt:')) {
      const numeric = parseInt(id.slice(3), 10);
      if (Number.isFinite(numeric)) await ytFavs.removeFavorite(numeric);
      return;
    }
    return removeFavorite(id);
  }, [removeFavorite, ytFavs]);

  return { handleToggleTileFavorite, handlePlayFavorite, mergedFavorites, handleRemoveFavoriteSmart };
}
