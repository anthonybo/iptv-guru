import React from 'react';
import {
  SettingsModal, BlacklistModal, TrendingModal, AllGamesModal, StreamFeedsDrawer, BreakingModal, YouTubeModal,
  BroadcasterCoverageModal, ChannelPickerModal, FavoritesPanel, LayoutPanel, DrawerShell, MultiViewTaskBar
} from './index';
import {
  SEARCH_ICON, FLAME_ICON, BALL_ICON, BROADCAST_ICON, YOUTUBE_ICON, BREAKING_ICON, BAN_ICON,
  GEAR_ICON, HEART_ICON, LAYOUT_ICON, FEEDS_ICON
} from './panelIcons';

/** Every drawer of the Multi-View page, and the dock they minimize into. */
export default function MultiViewDrawers({
  panels, panelCallbacks, picks, feeds, drawerTopGap, drawerBottomGap, tickerHeight,
  isPanelMounted, isPanelOpen, getPanel, restorePanel, closePanel, pickerState, sessionId,
  handleSearchClose, onSearchFromPicker, pickerFocusRef, favorites, favoritesLoading, isFavorite,
  toggleFavorite, removeFavorite, reorderFavorites, handlePlayFavorite, streams, autoFillSettings,
  setAutoFillSettings, blacklistedChannels, removeFromBlacklist, layoutMode, setLayoutMode,
  toggleTicker, isTheatreMode, setTheatreMode
}) {
  const {
    onMinimizeSearch, onMinimizeTrending, onMinimizeAllGames, onMinimizeBreaking,
    onMinimizeYouTube, onMinimizeCoverage, onMinimizeBlacklist, onMinimizeSettings,
    onMinimizeFavorites, onMinimizeLayout, onCloseTrending, onCloseAllGames, onCloseBreaking,
    onCloseYouTube, onCloseCoverage, onCloseBlacklist, onCloseSettings, onCloseFavorites,
    onCloseLayout, onStatusSearch, onStatusTrending, onStatusAllGames, onStatusBreaking,
    onStatusYouTube, onStatusCoverage, onVisibleFocusSearch
  } = panelCallbacks;
  const {
    onTrendingPick, onAllGamesPick, onAllGamesPickBroadcaster, onBreakingPick, onYouTubePick,
    onCoverageTest
  } = picks;
  const {
    feedsStream, onMinimizeFeeds, onCloseFeeds, onStatusFeeds, onFeedsSwap, onFeedsAdd
  } = feeds;

  return (
    <>
      {/* SEARCH / CHANNEL PICKER — the most-used drawer.
          Drawer width 540px (dense rows, two-column metadata). */}
      {isPanelMounted('search') && (
        <DrawerShell
          isMounted={isPanelMounted('search')}
          isVisible={isPanelOpen('search')}
          width={540}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title={getPanel('search')?.title || 'Search'}
          subtitle={pickerState.subtitle}
          icon={SEARCH_ICON}
          spineColor="cyan"
          status={getPanel('search')?.status}
          onMinimize={onMinimizeSearch}
          onClose={handleSearchClose}
          onVisibleFocus={onVisibleFocusSearch}
        >
          <ChannelPickerModal
            {...pickerState}
            isOpen={isPanelMounted('search')}
            isVisible={isPanelOpen('search')}
            sessionId={sessionId}
            // No onAfterPick: the search panel stays open after a pick.
            // Minimising on every add meant building a 4-tile view from
            // one search took four searches, because the results were
            // gone the moment the first channel landed. Closing is the
            // user's call — the header keeps its minimise and close
            // buttons, and Esc still docks the panel.
            onSearch={onSearchFromPicker}
            autoFocusRef={pickerFocusRef}
            onStatusChange={onStatusSearch}
            favorites={favorites}
            favoritesLoading={favoritesLoading}
            isFavorite={isFavorite}
            onToggleFavorite={toggleFavorite}
          />
        </DrawerShell>
      )}

      {/* TRENDING */}
      {isPanelMounted('trending') && (
        <DrawerShell
          isMounted={isPanelMounted('trending')}
          isVisible={isPanelOpen('trending')}
          width={460}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="Trending"
          subtitle="YT · Twitch · Reddit · Bluesky"
          icon={FLAME_ICON}
          spineColor="rose"
          status={getPanel('trending')?.status}
          onMinimize={onMinimizeTrending}
          onClose={onCloseTrending}
        >
          <TrendingModal
            isOpen={isPanelMounted('trending')}
            onPick={onTrendingPick}
            onAfterPick={onMinimizeTrending}
            onStatusChange={onStatusTrending}
          />
        </DrawerShell>
      )}

      {/* ALL GAMES — densest list, 560px feels right. */}
      {isPanelMounted('allgames') && (
        <DrawerShell
          isMounted={isPanelMounted('allgames')}
          isVisible={isPanelOpen('allgames')}
          width={560}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="Today's Slate"
          subtitle="Live · scheduled · final"
          icon={BALL_ICON}
          spineColor="amber"
          status={getPanel('allgames')?.status}
          onMinimize={onMinimizeAllGames}
          onClose={onCloseAllGames}
        >
          <AllGamesModal
            isOpen={isPanelMounted('allgames')}
            onPick={onAllGamesPick}
            onPickBroadcaster={onAllGamesPickBroadcaster}
            onAfterPick={onMinimizeAllGames}
            onStatusChange={onStatusAllGames}
          />
        </DrawerShell>
      )}

      {/* OTHER FEEDS — every candidate feed for one tile, with
          quality tests and Swap / Add. 520px fits a feed name, its
          badges and the stacked Test / Swap / Add column. */}
      {isPanelMounted('feeds') && (
        <DrawerShell
          isMounted={isPanelMounted('feeds')}
          isVisible={isPanelOpen('feeds')}
          width={520}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="Other feeds"
          subtitle={feedsStream?.name ? String(feedsStream.name).trim() : undefined}
          icon={FEEDS_ICON}
          spineColor="emerald"
          status={getPanel('feeds')?.status}
          onMinimize={onMinimizeFeeds}
          onClose={onCloseFeeds}
        >
          <StreamFeedsDrawer
            stream={feedsStream}
            streams={streams}
            canAdd={streams.length < autoFillSettings.maxSlots}
            onSwap={onFeedsSwap}
            onAdd={onFeedsAdd}
            onStatusChange={onStatusFeeds}
          />
        </DrawerShell>
      )}

      {/* BREAKING — real-time real-world events (fires, pursuits,
          weather, big sports moments) synthesized by the LLM
          rotation from Reddit / sports-event signals. 500px gives
          event chips room for title + summary + channel chips
          without wrapping prematurely. */}
      {isPanelMounted('breaking') && (
        <DrawerShell
          isMounted={isPanelMounted('breaking')}
          isVisible={isPanelOpen('breaking')}
          width={500}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="Breaking"
          subtitle="AI-synthesized live events"
          icon={BREAKING_ICON}
          spineColor="cyan"
          status={getPanel('breaking')?.status}
          onMinimize={onMinimizeBreaking}
          onClose={onCloseBreaking}
        >
          <BreakingModal
            isOpen={isPanelMounted('breaking')}
            onPick={onBreakingPick}
            onAfterPick={onMinimizeBreaking}
            onStatusChange={onStatusBreaking}
          />
        </DrawerShell>
      )}

      {/* YOUTUBE — URL paste / search / favorites tabs. 480px is
          comfortable for the URL input + paste hints; gives the
          row layout room for the channel handle + LIVE chip. */}
      {isPanelMounted('youtube') && (
        <DrawerShell
          isMounted={isPanelMounted('youtube')}
          isVisible={isPanelOpen('youtube')}
          width={480}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="YouTube"
          subtitle="URL · search · favorites"
          icon={YOUTUBE_ICON}
          spineColor="rose"
          status={getPanel('youtube')?.status}
          onMinimize={onMinimizeYouTube}
          onClose={onCloseYouTube}
        >
          <YouTubeModal
            isOpen={isPanelMounted('youtube')}
            isVisible={isPanelOpen('youtube')}
            onPick={onYouTubePick}
            onAfterPick={onMinimizeYouTube}
            onStatusChange={onStatusYouTube}
          />
        </DrawerShell>
      )}

      {/* BROADCASTER COVERAGE */}
      {isPanelMounted('coverage') && (
        <DrawerShell
          isMounted={isPanelMounted('coverage')}
          isVisible={isPanelOpen('coverage')}
          width={560}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="Broadcaster Coverage"
          subtitle="Alias gaps & match stats"
          icon={BROADCAST_ICON}
          spineColor="indigo"
          status={getPanel('coverage')?.status}
          onMinimize={onMinimizeCoverage}
          onClose={onCloseCoverage}
        >
          <BroadcasterCoverageModal
            isOpen={isPanelMounted('coverage')}
            onTestCode={onCoverageTest}
            onStatusChange={onStatusCoverage}
          />
        </DrawerShell>
      )}

      {/* BLACKLIST — slim, 380px. */}
      {isPanelMounted('blacklist') && (
        <DrawerShell
          isMounted={isPanelMounted('blacklist')}
          isVisible={isPanelOpen('blacklist')}
          width={380}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="Blacklist"
          icon={BAN_ICON}
          spineColor="rose"
          status={getPanel('blacklist')?.status}
          onMinimize={onMinimizeBlacklist}
          onClose={onCloseBlacklist}
        >
          <BlacklistModal
            isOpen={isPanelMounted('blacklist')}
            blacklistedChannels={blacklistedChannels}
            onRemoveFromBlacklist={removeFromBlacklist}
          />
        </DrawerShell>
      )}

      {/* SETTINGS — wide because of the section nav. */}
      {isPanelMounted('settings') && (
        <DrawerShell
          isMounted={isPanelMounted('settings')}
          isVisible={isPanelOpen('settings')}
          width={580}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="Multi-View Settings"
          subtitle="Auto-fill · player · display"
          icon={GEAR_ICON}
          spineColor="emerald"
          onMinimize={onMinimizeSettings}
          onClose={onCloseSettings}
        >
          <SettingsModal
            isOpen={isPanelMounted('settings')}
            streams={streams}
            autoFillSettings={autoFillSettings}
            setAutoFillSettings={setAutoFillSettings}
          />
        </DrawerShell>
      )}

      {/* FAVORITES — compact, 340px. */}
      {isPanelMounted('favorites') && (
        <DrawerShell
          isMounted={isPanelMounted('favorites')}
          isVisible={isPanelOpen('favorites')}
          width={340}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="Favorites"
          icon={HEART_ICON}
          spineColor="amber"
          status={getPanel('favorites')?.status}
          onMinimize={onMinimizeFavorites}
          onClose={onCloseFavorites}
        >
          <FavoritesPanel
            isOpen={isPanelMounted('favorites')}
            favorites={favorites}
            streams={streams}
            onPlay={handlePlayFavorite}
            onRemove={removeFavorite}
            onReorder={reorderFavorites}
          />
        </DrawerShell>
      )}

      {/* LAYOUT — compact, 340px. */}
      {isPanelMounted('layout') && (
        <DrawerShell
          isMounted={isPanelMounted('layout')}
          isVisible={isPanelOpen('layout')}
          width={340}
          topGap={drawerTopGap}
          bottomGap={drawerBottomGap}
          title="Layout"
          icon={LAYOUT_ICON}
          spineColor="cyan"
          status={getPanel('layout')?.status}
          onMinimize={onMinimizeLayout}
          onClose={onCloseLayout}
        >
          <LayoutPanel
            isOpen={isPanelMounted('layout')}
            layoutMode={layoutMode}
            onLayoutChange={setLayoutMode}
            showTicker={autoFillSettings.showLiveScoresTicker}
            onToggleTicker={toggleTicker}
            isTheatreMode={isTheatreMode}
            onToggleTheatre={() => setTheatreMode((v) => !v)}
            streamsCount={streams.length}
          />
        </DrawerShell>
      )}

      {/* ── TASKBAR / DOCK ──────────────────────────────────
          Only mounts when at least one panel is minimized. */}
      <MultiViewTaskBar
        panels={panels.minimizedPanels}
        onRestore={restorePanel}
        onClose={closePanel}
        topOffset={drawerTopGap}
        bottomOffset={tickerHeight}
      />
    </>
  );
}
