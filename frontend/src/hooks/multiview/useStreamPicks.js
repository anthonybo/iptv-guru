import { useCallback } from 'react';
import { showToast } from '../../components/Toast';
import { readNdjson, isLinearStation } from '../../components/MultiView/slateData';
import { addToMultiview } from '../../utils/multiviewManager';

/** What each discovery drawer and the Lineup shelf do with the thing you picked. */
export default function useStreamPicks({ streams, searchByName, handleTickerEventClick }) {
  // Stable picker / test callbacks for each discovery panel. The
  // searchByName + handleTickerEventClick references are themselves
  // useCallback'd inside their respective hooks; if they ever start
  // churning identity, this useMemo wall stops the lag at the door.
  const onTrendingPick = useCallback(
    (channel, signal) => searchByName(channel.name, { mode: 'brand', signal }),
    [searchByName]
  );
  // Resolves to the search outcome; the slate shows it and only minimizes
  // when a stream was actually added.
  const onAllGamesPick = useCallback(
    (event, signal, onProgress) => handleTickerEventClick(event, { signal, onProgress }),
    [handleTickerEventClick]
  );
  const onAllGamesPickBroadcaster = useCallback(
    (code, signal) => searchByName(code, { mode: 'brand', signal }),
    [searchByName]
  );

  // The Lineup shelf's Play: every way of finding the game, in order, with
  // each stage reported to the card's stepper.
  //   1. search   channels named for the game (TV guide first, then names)
  //   2. refresh  if nothing was found: re-fetch the game's carrier
  //               categories on the best accounts (per-game slots are
  //               renamed daily), then search again
  //   3. station  the broadcaster's own channel, when it is a real network
  //               (ESPN, beIN Sports…), not a streaming service
  const onShelfPlay = useCallback(async (event, signal, onProgress) => {
    const stage = (name, extra = {}) => onProgress?.({ phase: 'stage', stage: name, ...extra });
    const won = (r) => r === true || Boolean(r?.success);
    stage('search');
    let result = await handleTickerEventClick(event, { signal, onProgress, quiet: true });
    if (won(result) || result?.cancelled || signal?.aborted) return result;

    stage('refresh');
    try {
      const token = localStorage.getItem('auth_token') || sessionStorage.getItem('token') || localStorage.getItem('token');
      const resp = await fetch('/api/live-events/event-listings/refresh-for-event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Accept: 'application/x-ndjson' },
        body: JSON.stringify({ eventId: event.event_id, broadcasts: event.broadcasts || [] }),
        signal
      });
      const done = resp.ok ? await readNdjson(resp, (m) => onProgress?.(m)) : null;
      if (done?.refreshed > 0 && !signal?.aborted) {
        stage('search', { retry: true });
        result = await handleTickerEventClick(event, { signal, onProgress, quiet: true });
        if (won(result) || result?.cancelled || signal?.aborted) return result;
      }
    } catch (err) {
      if (err?.name === 'AbortError') return { success: false, cancelled: true };
    }

    for (const station of (event.broadcasts || []).filter(isLinearStation)) {
      if (signal?.aborted) return { success: false, cancelled: true };
      stage('station', { via: station });
      if (await searchByName(station, { mode: 'brand', signal, quiet: true })) {
        return { success: true, channelName: station };
      }
    }
    showToast(`No working stream for ${event.away_team && event.home_team ? `${event.away_team} vs ${event.home_team}` : event.event_name || 'this game'}`, 'error');
    return result && typeof result === 'object' ? { ...result, success: false } : { success: false };
  }, [handleTickerEventClick, searchByName]);

  // Breaking-events modal hands back a pre-resolved channel object:
  //   { id, sourceId, name, url, sourceType, sourceName, logo, ... }
  // — or, when a hint has no catalog match, an unresolved pick with
  // only `name` set. For the resolved case we go straight to
  // addToMultiview (the backend POST fills in sourceUrl/username/etc
  // from iptv_sources via the sourceId). For the unresolved case we
  // fall through to searchByName so the user still gets a result.
  const onBreakingPick = useCallback(async (pick) => {
    if (!pick || !pick.name) return false;

    const isResolved = pick.id && pick.sourceId !== null && pick.sourceId !== undefined && pick.url;
    if (!isResolved) {
      // Unresolved hint — brand-search fallback.
      return searchByName(pick.name, { mode: 'brand' });
    }

    // Already on screen? Don't double-add.
    const alreadyOnScreen = streams.some(
      (s) => s.id === pick.id && s.sourceId === pick.sourceId
    );
    if (alreadyOnScreen) {
      showToast(`"${pick.name}" is already on screen`, 'info');
      return false;
    }

    const channel = {
      id: pick.id,
      sourceId: pick.sourceId,
      name: pick.name,
      logo: pick.logo || null,
      url: pick.url,
      sourceType: pick.sourceType || null,    // backend looks up the rest from iptv_sources
      sourceName: pick.sourceName || null,
      searchQuery: pick.searchQuery || pick.name
    };
    const ok = await addToMultiview(channel);
    if (ok) {
      window.dispatchEvent(new Event('multiviewUpdate'));
      showToast(`Added "${pick.name}" to Multi-View`, 'success');
      return true;
    }
    showToast(`Failed to add "${pick.name}"`, 'error');
    return false;
  }, [searchByName, streams]);

  // YouTube picker hands back a fully-shaped stream payload (sourceType
  // 'youtube', sourceId 0). Route through the same addToMultiview path
  // as every other stream source so persistence, dedupe, and layout
  // ripple work uniformly.
  const onYouTubePick = useCallback(async (stream) => {
    if (!stream || !stream.id) return false;
    const alreadyOnScreen = streams.some(
      (s) => s.id === stream.id && s.sourceType === 'youtube'
    );
    if (alreadyOnScreen) {
      showToast(`"${stream.name}" is already on screen`, 'info');
      return false;
    }
    const ok = await addToMultiview(stream);
    if (ok) {
      window.dispatchEvent(new Event('multiviewUpdate'));
      showToast(`Added "${stream.name}" to Multi-View`, 'success');
      return true;
    }
    showToast(`Failed to add "${stream.name}"`, 'error');
    return false;
  }, [streams]);

  const onCoverageTest = useCallback(
    (code, signal, aliases) => searchByName(code, { mode: 'brand', signal, aliases }),
    [searchByName]
  );

  return {
    onTrendingPick, onAllGamesPick, onAllGamesPickBroadcaster, onShelfPlay, onBreakingPick, onYouTubePick, onCoverageTest
  };
}
