import { useCallback, useEffect, useState } from 'react';

/** The page's settings that survive a reload: auto-fill, layout, chatter feed, parked tiles. */
export function useWallPreferences() {
  const [autoFillSettings, setAutoFillSettings] = useState(() => {
    const saved = localStorage.getItem('multiview_autofill_settings');
    const defaults = {
      maxSlots: 4,
      avoidDuplicateSources: true,
      avoidDuplicateEvents: true,
      minQuality: 0,
      showLiveScoresTicker: false,
      playerType: 'mpegts-player',
      // Commercial auto-skip — off by default. When enabled, both
      // audio and logo detection run unless individually disabled.
      commercialAutoSkip: false,
      // Audio-follow: when a break hits the audible stream, move audio to an
      // ad-free one (silent if all are in ads). Opt-in.
      commercialAudioFollow: false,
      commercialDetectAudio: true,
      commercialDetectLogo: true
    };
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return { ...defaults, ...parsed };
      } catch { return defaults; }
    }
    return defaults;
  });
  const [layoutMode, setLayoutMode] = useState(() => {
    const saved = localStorage.getItem('multiview_layout_mode');
    return saved || 'grid';
  });
  // Live-chatter feed side panel. Unlike the drawer panels (overlays),
  // this opens as a column BESIDE the grid so videos + chatter are both
  // visible. open/width/tag persist so it comes back the way you left it.
  const [feedPanel, setFeedPanel] = useState(() => {
    const saved = localStorage.getItem('multiview_social_feed');
    const defaults = { open: false, width: 380, tags: ['OPLive'] };
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        // Migrate the old single-tag shape ({ tag: 'OPLive' }) to tags[].
        const tags = Array.isArray(parsed.tags)
          ? parsed.tags
          : (parsed.tag ? [parsed.tag] : defaults.tags);
        return { ...defaults, ...parsed, tags: tags.length ? tags : defaults.tags };
      } catch { return defaults; }
    }
    return defaults;
  });
  // Functional updates so these stay referentially stable (no feedPanel dep).
  const toggleFeedPanel = useCallback(() => setFeedPanel((p) => ({ ...p, open: !p.open })), []);
  const closeFeedPanel = useCallback(() => setFeedPanel((p) => ({ ...p, open: false })), []);
  const setFeedTags = useCallback((tags) => setFeedPanel((p) => ({
    ...p, tags: (Array.isArray(tags) && tags.length) ? tags : ['OPLive']
  })), []);
  const setFeedWidth = useCallback((width) => setFeedPanel((p) => ({ ...p, width })), []);
  // Minimize-to-tray: streams "parked" in the bottom shelf — still playing,
  // shrunk, out of the way (e.g. park a stream when an ad comes up, watch
  // the others, restore it after). Keyed by stable `${sourceId}_${id}` so a
  // parked stream survives an auto-refresh instead of popping back.
  const [minimizedKeys, setMinimizedKeys] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('multiview_minimized') || '[]');
      return new Set(Array.isArray(saved) ? saved : []);
    } catch { return new Set(); }
  });
  const toggleMinimize = useCallback((stableKey) => {
    setMinimizedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(stableKey)) next.delete(stableKey);
      else next.add(stableKey);
      return next;
    });
  }, []);

  return {
    autoFillSettings, setAutoFillSettings, layoutMode, setLayoutMode,
    feedPanel, toggleFeedPanel, closeFeedPanel, setFeedTags, setFeedWidth,
    minimizedKeys, setMinimizedKeys, toggleMinimize
  };
}

/** Saves them. Separate from the state so the page can run these where its other effects are. */
export function useSaveWallPreferences({ autoFillSettings, layoutMode, feedPanel, minimizedKeys, setMinimizedKeys, streams, loadingStreams }) {
  useEffect(() => {
    localStorage.setItem('multiview_autofill_settings', JSON.stringify(autoFillSettings));
  }, [autoFillSettings]);
  useEffect(() => {
    localStorage.setItem('multiview_layout_mode', layoutMode);
  }, [layoutMode]);
  useEffect(() => {
    localStorage.setItem('multiview_social_feed', JSON.stringify(feedPanel));
  }, [feedPanel]);
  useEffect(() => {
    localStorage.setItem('multiview_minimized', JSON.stringify([...minimizedKeys]));
  }, [minimizedKeys]);
  // Drop parked keys for streams that no longer exist (removed tiles), so
  // the shelf can't hold a ghost. Not while the wall is still loading: its list is empty
  // then, and every parked tile was forgotten on reload.
  useEffect(() => {
    if (loadingStreams) return;
    setMinimizedKeys((prev) => {
      if (prev.size === 0) return prev;
      const present = new Set(streams.map((s) => `${s.sourceId}_${s.id}`));
      let changed = false;
      const next = new Set();
      for (const k of prev) { if (present.has(k)) next.add(k); else changed = true; }
      return changed ? next : prev;
    });
  }, [streams, loadingStreams, setMinimizedKeys]);
}
