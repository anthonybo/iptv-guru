import { useCallback } from 'react';
import {
  SEARCH_ICON, FLAME_ICON, BALL_ICON, BROADCAST_ICON, YOUTUBE_ICON, BREAKING_ICON, BAN_ICON,
  GEAR_ICON, HEART_ICON, LAYOUT_ICON
} from '../../components/MultiView/panelIcons';

/** Open, minimize, close and status callbacks for every drawer, each with a stable identity. */
export default function usePanelCallbacks({
  openPanel, togglePanelManager, minimizePanel, closePanel, setPanelStatus, openPickerEmptyHook, pickerFocusRef
}) {
  // ─── Panel openers (rail icons + command palette) ──────────────────
  // Each rail icon → panel.open with the module's descriptor (title,
  // spine color, icon). Calling .open while a panel is already in the
  // stack restores it; calling on the currently-open panel keeps it
  // (no flicker).
  const openSearchPanel = useCallback(() => {
    openPanel('search', { title: 'Search', spineColor: 'cyan', icon: SEARCH_ICON });
    openPickerEmptyHook();
  }, [openPanel, openPickerEmptyHook]);

  const openTrendingPanel = useCallback(() => {
    openPanel('trending', { title: 'Trending', spineColor: 'rose', icon: FLAME_ICON });
  }, [openPanel]);

  const openAllGamesPanel = useCallback(() => {
    openPanel('allgames', { title: "Today's Slate", spineColor: 'amber', icon: BALL_ICON });
  }, [openPanel]);

  const openBreakingPanel = useCallback(() => {
    openPanel('breaking', { title: 'Breaking', spineColor: 'cyan', icon: BREAKING_ICON });
  }, [openPanel]);

  const openYouTubePanel = useCallback(() => {
    openPanel('youtube', { title: 'YouTube', spineColor: 'rose', icon: YOUTUBE_ICON });
  }, [openPanel]);

  const openCoveragePanel = useCallback(() => {
    openPanel('coverage', { title: 'Broadcaster Coverage', spineColor: 'indigo', icon: BROADCAST_ICON });
  }, [openPanel]);

  const openBlacklistPanel = useCallback(() => {
    openPanel('blacklist', { title: 'Blacklist', spineColor: 'rose', icon: BAN_ICON });
  }, [openPanel]);

  const openSettingsPanel = useCallback(() => {
    openPanel('settings', { title: 'Settings', spineColor: 'emerald', icon: GEAR_ICON });
  }, [openPanel]);

  const openFavoritesPanel = useCallback(() => {
    togglePanelManager('favorites', { title: 'Favorites', spineColor: 'amber', icon: HEART_ICON });
  }, [togglePanelManager]);

  const openLayoutPanel = useCallback(() => {
    togglePanelManager('layout', { title: 'Layout', spineColor: 'cyan', icon: LAYOUT_ICON });
  }, [togglePanelManager]);

  // ─── Stable per-panel callback bundles ─────────────────────────────
  // The inline arrows we were passing to drawer/modal props
  // (onMinimize, onClose, onStatusChange, onAfterPick) had a fresh
  // identity every render. React.memo couldn't kick in, so every
  // page re-render (4Hz from the commercial orchestrator + every
  // keystroke + every panel state mutation) re-rendered ALL mounted
  // drawer bodies — which is what was making the search drawer feel
  // sticky and intercepting clicks on the header's minimize button.
  // Bind these once per panel id and reuse the references.
  const onMinimizeSearch    = useCallback(() => minimizePanel('search'),    [minimizePanel]);
  const onMinimizeTrending  = useCallback(() => minimizePanel('trending'),  [minimizePanel]);
  const onMinimizeAllGames  = useCallback(() => minimizePanel('allgames'),  [minimizePanel]);
  const onMinimizeBreaking  = useCallback(() => minimizePanel('breaking'),  [minimizePanel]);
  const onMinimizeYouTube   = useCallback(() => minimizePanel('youtube'),   [minimizePanel]);
  const onMinimizeCoverage  = useCallback(() => minimizePanel('coverage'),  [minimizePanel]);
  const onMinimizeBlacklist = useCallback(() => minimizePanel('blacklist'), [minimizePanel]);
  const onMinimizeSettings  = useCallback(() => minimizePanel('settings'),  [minimizePanel]);
  const onMinimizeFavorites = useCallback(() => minimizePanel('favorites'), [minimizePanel]);
  const onMinimizeLayout    = useCallback(() => minimizePanel('layout'),    [minimizePanel]);

  const onCloseTrending  = useCallback(() => closePanel('trending'),  [closePanel]);
  const onCloseAllGames  = useCallback(() => closePanel('allgames'),  [closePanel]);
  const onCloseBreaking  = useCallback(() => closePanel('breaking'),  [closePanel]);
  const onCloseYouTube   = useCallback(() => closePanel('youtube'),   [closePanel]);
  const onCloseCoverage  = useCallback(() => closePanel('coverage'),  [closePanel]);
  const onCloseBlacklist = useCallback(() => closePanel('blacklist'), [closePanel]);
  const onCloseSettings  = useCallback(() => closePanel('settings'),  [closePanel]);
  const onCloseFavorites = useCallback(() => closePanel('favorites'), [closePanel]);
  const onCloseLayout    = useCallback(() => closePanel('layout'),    [closePanel]);

  const onStatusSearch   = useCallback((s) => setPanelStatus('search',   s), [setPanelStatus]);
  const onStatusTrending = useCallback((s) => setPanelStatus('trending', s), [setPanelStatus]);
  const onStatusAllGames = useCallback((s) => setPanelStatus('allgames', s), [setPanelStatus]);
  const onStatusBreaking = useCallback((s) => setPanelStatus('breaking', s), [setPanelStatus]);
  const onStatusYouTube  = useCallback((s) => setPanelStatus('youtube',  s), [setPanelStatus]);
  const onStatusCoverage = useCallback((s) => setPanelStatus('coverage', s), [setPanelStatus]);

  const onVisibleFocusSearch = useCallback(() => pickerFocusRef.current?.focus?.(), []);

  return {
    openSearchPanel, openTrendingPanel, openAllGamesPanel, openBreakingPanel, openYouTubePanel,
    openCoveragePanel, openBlacklistPanel, openSettingsPanel, openFavoritesPanel, openLayoutPanel,
    onMinimizeSearch, onMinimizeTrending, onMinimizeAllGames, onMinimizeBreaking,
    onMinimizeYouTube, onMinimizeCoverage, onMinimizeBlacklist, onMinimizeSettings,
    onMinimizeFavorites, onMinimizeLayout, onCloseTrending, onCloseAllGames, onCloseBreaking,
    onCloseYouTube, onCloseCoverage, onCloseBlacklist, onCloseSettings, onCloseFavorites,
    onCloseLayout, onStatusSearch, onStatusTrending, onStatusAllGames, onStatusBreaking,
    onStatusYouTube, onStatusCoverage, onVisibleFocusSearch
  };
}
