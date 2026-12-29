import { useCallback, useState } from 'react';
import { showToast } from '../../components/Toast';
import { FEEDS_ICON } from '../../components/MultiView/panelIcons';
import { addToMultiview } from '../../utils/multiviewManager';

export default function useFeedsDrawer({
  streams, autoFillSettings, swapStream, openPanel, minimizePanel, closePanel, setPanelStatus
}) {
  // ─── Other feeds drawer ────────────────────────────────────────────
  // Per-tile list of every candidate feed for what the tile is playing,
  // with quality tests and Swap / Add (components/MultiView/StreamFeedsDrawer).
  const [feedsStream, setFeedsStream] = useState(null);
  const openFeedsPanel = useCallback((stream) => {
    setFeedsStream(stream);
    openPanel('feeds', {
      title: stream?.name ? `Feeds: ${String(stream.name).trim()}` : 'Other feeds',
      spineColor: 'emerald',
      icon: FEEDS_ICON
    });
  }, [openPanel]);
  const onMinimizeFeeds = useCallback(() => minimizePanel('feeds'), [minimizePanel]);
  const onCloseFeeds = useCallback(() => { closePanel('feeds'); setFeedsStream(null); }, [closePanel]);
  const onStatusFeeds = useCallback((s) => setPanelStatus('feeds', s), [setPanelStatus]);

  // Keep the tile's identity on the new feed (game, search query), so the
  // drawer's list and later find-alternative runs stay anchored to it.
  const feedIdentity = (target, channel) => ({
    ...channel,
    espnEventId:   channel.espnEventId   ?? target?.espnEventId   ?? null,
    espnEventName: channel.espnEventName ?? target?.espnEventName ?? null,
    searchQuery:   channel.searchQuery   ?? target?.searchQuery   ?? target?.name ?? null
  });

  const onFeedsSwap = useCallback(async (channel) => {
    const target = feedsStream;
    if (!target) return false;
    const next = feedIdentity(target, channel);
    const ok = await swapStream(target, next);
    if (ok) {
      window.dispatchEvent(new Event('multiviewUpdate'));
      showToast(`Switched to "${String(channel.name || '').trim()}"`, 'success');
      setFeedsStream(next);
    } else {
      showToast('Could not switch to that feed', 'error');
    }
    return ok;
  }, [feedsStream, swapStream]);

  const onFeedsAdd = useCallback(async (channel) => {
    if (streams.length >= autoFillSettings.maxSlots) {
      showToast(`Already at max slots (${autoFillSettings.maxSlots})`, 'info');
      return false;
    }
    const ok = await addToMultiview(feedIdentity(feedsStream, channel));
    if (ok) {
      window.dispatchEvent(new Event('multiviewUpdate'));
      showToast(`Added "${String(channel.name || '').trim()}"`, 'success');
    } else {
      showToast('Could not add that feed', 'error');
    }
    return ok;
  }, [feedsStream, streams.length, autoFillSettings.maxSlots]);

  return { feedsStream, openFeedsPanel, onMinimizeFeeds, onCloseFeeds, onStatusFeeds, onFeedsSwap, onFeedsAdd };
}
