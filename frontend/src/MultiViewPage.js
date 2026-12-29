import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import ConfirmModal from './components/ConfirmModal';
import { useAppContext } from './contexts/AppContext';
import { calculateLayout } from './utils/multiviewManager';

// Import extracted components
import {
  MultiViewGrid,
  LineupShelf,
  MultiViewRail,
  MultiViewTopBar,
  CommandPalette,
  OPLiveFeedPanel
} from './components/MultiView';
import MultiViewDrawers from './components/MultiView/MultiViewDrawers';
import { SEARCH_ICON, GEAR_ICON } from './components/MultiView/panelIcons';
import LiveScoresTicker from './components/LiveScoresTicker';
import { useMultiViewChrome } from './hooks/multiview/useMultiViewChrome';
import { useTodaySlate } from './components/MultiView/slateData';

// Behavior hooks that own self-contained slices of this page. Keeps the
// component focused on rendering + wiring.
import { useBlacklist } from './hooks/multiview/useBlacklist';
import { useAutoFill } from './hooks/multiview/useAutoFill';
import { useFindAlternative } from './hooks/multiview/useFindAlternative';
import { useMultiViewStreams } from './hooks/multiview/useMultiViewStreams';
import { useStreamFinder } from './hooks/multiview/useStreamFinder';
import { useStreamSearch } from './hooks/multiview/useStreamSearch';
import { useChannelPicker } from './hooks/multiview/useChannelPicker';
import { useFavorites } from './hooks/multiview/useFavorites';
import { useCommandPalette } from './hooks/multiview/useCommandPalette';
import { useCommercialOrchestrator } from './hooks/multiview/useCommercialOrchestrator';
import usePanelManager from './hooks/multiview/usePanelManager';
import useYouTubeFavorites from './hooks/multiview/useYouTubeFavorites';
import useReturnRefresh from './hooks/multiview/useReturnRefresh';
import useStreamDeadRecovery from './hooks/multiview/useStreamDeadRecovery';
import useReleaseClosed from './hooks/multiview/useReleaseClosed';
import { useWallPreferences, useSaveWallPreferences } from './hooks/multiview/useWallPreferences';
import usePanelCallbacks from './hooks/multiview/usePanelCallbacks';
import useWallFavorites from './hooks/multiview/useWallFavorites';
import useStreamPicks from './hooks/multiview/useStreamPicks';
import useFeedsDrawer from './hooks/multiview/useFeedsDrawer';
import useWallCommands from './hooks/multiview/useWallCommands';
import useTileOrder from './hooks/multiview/useTileOrder';
import usePanelSync from './hooks/multiview/usePanelSync';

/**
 * MultiViewPage — Patchbay-layout multi-stream viewer.
 *
 *   ┌──┬──────────────────────────────────────────────┐
 *   │  │ PRESETS [05] · favorites strip      [⌘K]    │
 *   │R ├──────────────────────────────────────────────┤
 *   │A │                                              │
 *   │I │  ┌────────┐  ┌────────┐                      │
 *   │L │  │ TILE 1 │  │ TILE 2 │                      │
 *   │  │  └────────┘  └────────┘                      │
 *   │  │                                              │
 *   └──┴──────────────────────────────────────────────┘
 *
 * The left rail holds page-scoped controls grouped by verb (Find /
 * Discover / Saved / View). Panels (favorites, layout) slide in from
 * the rail's right edge over the tile area. ⌘K and "/" open the
 * command palette as a power-user accelerator. Per-tile controls
 * live in a hover OSD inside each StreamCell.
 */
const MultiViewPage = ({ sessionId }) => {
  const { isTheatreMode, setIsTheatreMode, showSidebar, setShowSidebar } = useAppContext();
  // How much room each section of chrome takes (rail, top bar, Lineup
  // shelf), each collapsible on its own or all at once.
  const chrome = useMultiViewChrome({ showSidebar, setShowSidebar });
  // Today's slate feeds both the Lineup shelf and the tiles' score lines.
  const slate = useTodaySlate({ enabled: !isTheatreMode });
  const slateEventsById = useMemo(
    () => new Map((slate.events || []).map((e) => [e.event_id, e])),
    [slate.events]
  );
  const [layout, setLayout] = useState({ columns: 1, rows: 1 });

  const {
    autoFillSettings, setAutoFillSettings, layoutMode, setLayoutMode,
    feedPanel, toggleFeedPanel, closeFeedPanel, setFeedTags, setFeedWidth,
    minimizedKeys, setMinimizedKeys, toggleMinimize
  } = useWallPreferences();

  // ─── Drawer/panel management ───────────────────────────────────────
  // Each rail icon opens a drawer via the panel manager (search,
  // trending, allgames, coverage, blacklist, settings, favorites,
  // layout). One drawer visible at a time; the rest dock in the
  // bottom taskbar but stay mounted so async work keeps running.
  const panels = usePanelManager();
  const ytFavs = useYouTubeFavorites({ enabled: true });
  // Destructure the stable callbacks (useCallback'd inside the hook
  // with [] deps) so memoised openers below don't churn on every
  // render — depending on the `panels` object directly would mean
  // every useCallback we build with it as a dep re-creates each render
  // (panels is a new object literal even though its methods are
  // stable references).
  const {
    open: openPanel,
    minimize: minimizePanel,
    restore: restorePanel,
    close: closePanel,
    toggle: togglePanelManager,
    setStatus: setPanelStatus,
    isMounted: isPanelMounted,
    isOpen: isPanelOpen,
    get: getPanel
  } = panels;
  // Ref for the channel picker's filter input so DrawerShell can
  // refocus it every time the drawer pops back into view.
  const pickerFocusRef = useRef(null);

  // ─── Hooks ─────────────────────────────────────────────────────────
  const {
    blacklistedChannels,
    addToBlacklist,
    removeFromBlacklist
  } = useBlacklist();

  const {
    streams,
    setStreams,
    mutedStreams,
    streamVolumes,
    setStreamVolume,
    streamQualities,
    setStreamQualities,
    loadingStreams,
    showClearConfirm,
    setShowClearConfirm,
    toggleMute,
    refreshStream,
    removeStream,
    clearAll,
    onQualityDetected
  } = useMultiViewStreams();

  const {
    searchingStream,
    searchStatus,
    setSearchingStream,
    setShowSportDropdown,
    searchingNews,
    cancelSearch,
    findLocalNews,
    findRandomSportsChannel,
    findRandomAnyChannel,
    handleTickerEventClick
  } = useStreamFinder({
    streams,
    autoFillSettings,
    // useStreamFinder pops settings when local-news fails for lack of
    // a saved location. Route that through the panel manager.
    setShowSettingsModal: (v) => {
      if (v) openPanel('settings', { title: 'Multi-View Settings', spineColor: 'emerald', icon: GEAR_ICON });
      else closePanel('settings');
    }
  });

  const {
    showSearchInput,
    setShowSearchInput,
    searchQuery,
    setSearchQuery,
    isSearching,
    searchByName
  } = useStreamSearch({ streams, autoFillSettings });

  const { autoFillProgress, handleAutoFill } = useAutoFill({
    streams,
    autoFillSettings,
    setSearchingStream,
    setShowSportDropdown
  });

  // Timestamp of the last visibility-change-to-hidden. Used by the
  // wake-up effect below to decide whether enough time has passed
  // that streams are likely stale and need a refresh.

  const {
    findingAlternativeFor,
    handleFindAlternative,
    handleFindDifferentGame,
    swapStream
  } = useFindAlternative({
    streams,
    setStreams,
    setStreamQualities,
    mutedStreams,
    autoFillSettings,
    refreshStream
  });

  const {
    pickerState,
    openForQuery: openPickerForQuery,
    openForStream: openPickerForStream,
    openEmpty: openPickerEmptyHook
  } = useChannelPicker({
    streams,
    setStreams,
    setStreamQualities,
    mutedStreams
  });

  // Single entry point for "run a search". Used by:
  //   - the TopBar's submit (handleSearchSubmit below)
  //   - the in-drawer search input (Enter / Search button)
  //
  // openPanel('search') is idempotent AND restores a minimized panel
  // back to the open state — that's the bug the user hit before this
  // wrapper existed: hitting the TopBar search while the drawer was
  // docked would update the data underneath but never re-surface the
  // drawer. Now every search routes through here, so the drawer
  // always pops back into view when fresh results arrive.
  const performSearch = useCallback(
    (q) => {
      openPanel('search', { title: 'Search', spineColor: 'cyan', icon: SEARCH_ICON });
      openPickerForQuery(q);
    },
    [openPanel, openPickerForQuery]
  );

  const {
    favorites,
    folders: favoriteFolders,
    loading: favoritesLoading,
    isFavorite,
    toggleFavorite,
    removeFavorite,
    reorder: reorderFavorites,
    bumpPlayed,
    createFolder: createFavoriteFolder,
    renameFolder: renameFavoriteFolder,
    deleteFolder: deleteFavoriteFolder,
    moveFavorite: moveFavoriteToFolder,
    reorderTopLevel: reorderTopLevelFavorites
  } = useFavorites();

  const palette = useCommandPalette();

  // Commercial auto-skip orchestrator — owns detection + mute-swap +
  // false-positive learning. Disabled until the user opts in via the
  // settings panel. Sub-toggles let them lean on just audio (sports)
  // or include logo detection (cable).
  const commercial = useCommercialOrchestrator({
    enabled: Boolean(autoFillSettings.commercialAutoSkip),
    audioFollow: Boolean(autoFillSettings.commercialAudioFollow),
    audioEnabled: autoFillSettings.commercialDetectAudio !== false,
    logoEnabled: autoFillSettings.commercialDetectLogo !== false,
    streams,
    mutedStreams,
    toggleMute
  });

  // ─── Effects ───────────────────────────────────────────────────────
  useEffect(() => { setLayout(calculateLayout(streams.length)); }, [streams.length]);
  useSaveWallPreferences({ autoFillSettings, layoutMode, feedPanel, minimizedKeys, setMinimizedKeys, streams, loadingStreams });
  usePanelSync({
    isTheatreMode, panels, openPanel, closePanel, setPanelStatus, blacklistedChannels, favorites, streams, pickerState
  });

  // ─── Wired handlers ────────────────────────────────────────────────

  const {
    handleToggleTileFavorite, handlePlayFavorite, mergedFavorites, handleRemoveFavoriteSmart
  } = useWallFavorites({ streams, favorites, isFavorite, toggleFavorite, removeFavorite, bumpPlayed, ytFavs });

  // Header search submit — open the picker so generic queries surface
  // every match rather than auto-adding whichever ffprobe-validates
  // first. Routes through `performSearch` so a TopBar search ALSO
  // restores the drawer when it was minimized.
  const handleSearchSubmit = useCallback((e) => {
    e?.preventDefault?.();
    const q = String(searchQuery || '').trim();
    if (q.length < 2) return;
    performSearch(q);
    setSearchQuery('');
    setShowSearchInput(false);
  }, [searchQuery, performSearch, setSearchQuery, setShowSearchInput]);

  const { activeId, streamOrder, handleDragStart, handleDragEnd } = useTileOrder(streams);

  // Back after the tab was hidden: refresh the tiles that are stuck.
  useReturnRefresh(streams, refreshStream);
  useReleaseClosed(streams, sessionId);

  // A tile declared dead: refresh it, then Find Alternative (hooks/multiview/useStreamDeadRecovery.js).
  const handleStreamDead = useStreamDeadRecovery({ refreshStream, handleFindAlternative });

  // Panel openers (rail icons + command palette) and per-panel callbacks.
  const panelCallbacks = usePanelCallbacks({
    openPanel, togglePanelManager, minimizePanel, closePanel, setPanelStatus, openPickerEmptyHook, pickerFocusRef
  });
  const {
    openSearchPanel, openTrendingPanel, openAllGamesPanel, openBreakingPanel, openYouTubePanel,
    openCoveragePanel, openBlacklistPanel, openSettingsPanel, openFavoritesPanel, openLayoutPanel
  } = panelCallbacks;

  // The in-drawer search calls the same path the TopBar uses, so
  // both surfaces restore the panel on a fresh query.
  const onSearchFromPicker = performSearch;

  const picks = useStreamPicks({ streams, searchByName, handleTickerEventClick });

  // Rail's `activePanel` prop expects a single id for the currently
  // open panel (drives the recessed/active visual state). Map panel
  // manager's openPanel into that contract.
  const activePanelId = panels.openPanel?.id || null;
  const togglePanel = useCallback((id) => {
    // Backwards-compatible hook for older rail wiring — favorites
    // and layout are the only callers via this shape.
    if (id === 'favorites') openFavoritesPanel();
    else if (id === 'layout') openLayoutPanel();
  }, [openFavoritesPanel, openLayoutPanel]);

  const setTheatreMode = useCallback((v) => {
    setIsTheatreMode(typeof v === 'function' ? v(isTheatreMode) : v);
  }, [isTheatreMode, setIsTheatreMode]);

  // Tickering toggle — modifies autoFillSettings (persisted).
  const toggleTicker = useCallback(() => {
    setAutoFillSettings((s) => ({ ...s, showLiveScoresTicker: !s.showLiveScoresTicker }));
  }, []);

  // Search activator from the rail — open the inline TopBar input.
  // The picker drawer pops as soon as the user submits a query (via
  // handleSearchSubmit) or types in the drawer's own filter input.
  const openSearch = useCallback(() => setShowSearchInput(true), [setShowSearchInput]);

  // "Open picker" rail icon — opens the modal with no query so the
  // user lands on the Favorites tab (or an empty Results tab if no
  // favorites yet). The filter input is ready for typing if they want
  // to search instead.
  const openPickerEmpty = openSearchPanel;

  const feeds = useFeedsDrawer({
    streams, autoFillSettings, swapStream, openPanel, minimizePanel, closePanel, setPanelStatus
  });

  // Wrap openForStream so the per-tile "alternate sources" button
  // opens the drawer too (the picker hook flips its own isOpen,
  // which the effect mirrors, but we want the descriptor right).
  const openPickerForStreamPanel = useCallback((stream) => {
    openPanel('search', {
      title: stream?.name ? `Alt: ${stream.name}` : 'Alt sources',
      spineColor: 'cyan',
      icon: SEARCH_ICON
    });
    openPickerForStream(stream);
  }, [openPanel, openPickerForStream]);

  // Close the search drawer fully — also resets the picker hook
  // state so the next open starts fresh.
  const handleSearchClose = useCallback(() => {
    closePanel('search');
    pickerState.onClose?.();
  }, [closePanel, pickerState]);

  const commands = useWallCommands({
    openSearch, handleAutoFill, openPickerEmpty, searchingNews, findLocalNews,
    findRandomSportsChannel, findRandomAnyChannel, openTrendingPanel, openAllGamesPanel,
    openYouTubePanel, openCoveragePanel, openFavoritesPanel, openBlacklistPanel, openSettingsPanel,
    openLayoutPanel, isTheatreMode, streams, autoFillSettings, toggleTicker, setShowClearConfirm,
    setTheatreMode
  });

  // ─── Render ────────────────────────────────────────────────────────
  // Layout offsets:
  //   - Ticker (when on) lives at the very bottom of the viewport,
  //     full-width, owned by the page wrapper.
  //   - Vertical dock (TaskBar) lives on the right edge of the
  //     content column, top to (bottom - ticker).
  //   - Drawers anchor top-left of the content column. Their bottom
  //     stops above the ticker; their width is unaffected by the
  //     dock (the dock overlays them on the right edge, but since
  //     drawers are 340-580px wide and the dock is 48px, the overlap
  //     is small and intentional — the dock is "on top of" the
  //     drawer's far edge, which already has the colored spine).
  const tickerHeight = autoFillSettings.showLiveScoresTicker ? 48 : 0;
  // Drawer's top starts BELOW the topbar so the topbar's controls
  // (favorites strip, inline search input, command palette button)
  // stay accessible without fighting the drawer for clicks.
  const drawerTopGap = isTheatreMode ? 0 : 40; // topbar is h-10 = 40px
  // Drawer's bottom = ticker so its body sits cleanly above the
  // ticker.
  const drawerBottomGap = tickerHeight;
  // Right-side dock width when at least one panel is docked. The
  // grid reserves this much padding-right so tiles don't extend
  // under it — the per-tile X-close button in the OSD would
  // otherwise be unreachable. 48 = MultiViewTaskBar's w-12.
  const dockWidth = panels.minimizedPanels.length > 0 ? 48 : 0;

  return (
    <div className="flex h-dvh overflow-hidden max-md:h-[calc(100dvh-3.5rem-env(safe-area-inset-bottom))]" style={{ background: '#0e0f12' }}>
      {/* Left rail — page-scoped controls. Hidden in theatre mode for
          true distraction-free viewing. */}
      {!isTheatreMode && chrome.rail !== 'open' && (
        <button
          type="button"
          onClick={chrome.toggleRail}
          title="Show tools"
          aria-label="Show tools"
          className="group flex-shrink-0 w-7 h-full flex flex-col items-center justify-center gap-2 border-r text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/50 transition-colors"
          style={{ background: '#0e0f12', borderColor: 'rgba(255,255,255,0.08)' }}
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 6l6 6-6 6" />
          </svg>
          <span className="text-[11px] font-semibold" style={{ writingMode: 'vertical-rl' }}>Tools</span>
        </button>
      )}
      {!isTheatreMode && chrome.rail === 'open' && (
        <MultiViewRail
          onCollapse={chrome.toggleRail}
          onSearch={openSearch}
          onAutoFill={() => handleAutoFill(null, null)}
          onOpenPicker={openPickerEmpty}
          onOpenTrending={openTrendingPanel}
          onOpenAllGames={openAllGamesPanel}
          onOpenBreaking={openBreakingPanel}
          onOpenYouTube={openYouTubePanel}
          onOpenCoverage={openCoveragePanel}
          onToggleFeed={toggleFeedPanel}
          feedOpen={feedPanel.open}
          onLocalNews={findLocalNews}
          onOpenBlacklist={openBlacklistPanel}
          onOpenSettings={openSettingsPanel}
          onOpenClearConfirm={() => setShowClearConfirm(true)}
          onOpenPalette={palette.open}
          activePanel={activePanelId}
          onTogglePanel={togglePanel}
          isTheatreMode={isTheatreMode}
          onToggleTheatre={() => setTheatreMode((v) => !v)}
          hasStreams={streams.length > 0}
          blacklistCount={blacklistedChannels.length}
          favoritesCount={favorites.length}
          searchingNews={searchingNews}
          autoFillProgress={autoFillProgress}
          isSearching={isSearching}
        />
      )}

      {/* Main content column — top bar above, grid below, slide-in
          panels overlay on top. `relative` is what anchors the panel
          positioning. */}
      <div className="relative flex-1 flex flex-col min-w-0">
        {!isTheatreMode && (
          <MultiViewTopBar
            favorites={mergedFavorites}
            favoriteFolders={favoriteFolders}
            streams={streams}
            streamOrder={streamOrder}
            onPlayFavorite={handlePlayFavorite}
            onRemoveFavorite={handleRemoveFavoriteSmart}
            onCreateFavoriteFolder={createFavoriteFolder}
            onRenameFavoriteFolder={renameFavoriteFolder}
            onDeleteFavoriteFolder={deleteFavoriteFolder}
            onMoveFavoriteToFolder={moveFavoriteToFolder}
            onReorderTopLevelFavorites={async (items) => {
              const r = await reorderTopLevelFavorites(items);
              // YT favs are in a separate hook; refresh them so the
              // server-stamped position fields land in local state.
              try { await ytFavs.refresh?.(); } catch (_) {}
              return r;
            }}
            showSearchInput={showSearchInput}
            setShowSearchInput={setShowSearchInput}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            isSearching={isSearching}
            onSearchChannel={handleSearchSubmit}
            autoFillProgress={autoFillProgress}
            searchingStream={searchingStream}
            searchStatus={searchStatus}
            onCancelSearch={cancelSearch}
            onOpenPalette={palette.open}
            mode={chrome.topBar}
            onToggleCollapse={chrome.toggleTopBar}
            collapsedAll={chrome.collapsedAll}
            onCollapseAll={chrome.collapseAll}
            onRestoreAll={chrome.restoreAll}
          />
        )}

        {/* Tile grid */}
        <div
          className={`flex-1 ${isTheatreMode ? 'p-0 overflow-hidden' : 'p-3 overflow-auto'}`}
          style={isTheatreMode ? undefined : { paddingRight: `${12 + dockWidth}px` }}
        >
          <MultiViewGrid
            streams={streams}
            streamOrder={streamOrder}
            sessionId={sessionId}
            isTheatreMode={isTheatreMode}
            layout={layout}
            layoutMode={layoutMode}
            mutedStreams={mutedStreams}
            streamVolumes={streamVolumes}
            streamQualities={streamQualities}
            findingAlternativeFor={findingAlternativeFor}
            activeId={activeId}
            loadingStreams={loadingStreams}
            playerType={autoFillSettings.playerType}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onToggleMute={toggleMute}
            onVolumeChange={setStreamVolume}
            onRefresh={refreshStream}
            onStreamDead={handleStreamDead}
            onFindAlternative={handleFindAlternative}
            onFindDifferentGame={handleFindDifferentGame}
            onAlternateSources={openPickerForStreamPanel}
            onShowFeeds={feeds.openFeedsPanel}
            slateEventsById={slateEventsById}
            onBlacklist={addToBlacklist}
            onRemove={removeStream}
            isFavorited={(sourceId, id) =>
              Number(sourceId) === 0
                ? ytFavs.isFavorite(id)
                : isFavorite(sourceId, id)
            }
            onToggleFavorite={handleToggleTileFavorite}
            autoMutedKeys={commercial.autoMutedKeys}
            tileStates={commercial.tileStates}
            onRegisterVideoElement={null}
            onUnregisterVideoElement={null}
            onUndoAdMute={commercial.undoForKey}
            minimizedKeys={minimizedKeys}
            onToggleMinimize={toggleMinimize}
            onQualityDetected={onQualityDetected}
          />
        </div>

        {/* LINEUP SHELF — today's live games, what starts soon and your
            favorites under the wall; collapses to one row or a thin bar. */}
        {!isTheatreMode && (
          <div style={{ paddingRight: `${dockWidth}px` }} className="flex-shrink-0">
            <LineupShelf
              mode={chrome.shelf}
              onModeChange={chrome.setShelf}
              events={slate.events}
              favorites={mergedFavorites}
              streams={streams}
              onPlayEvent={picks.onShelfPlay}
              onPlayFavorite={handlePlayFavorite}
              onOpenSlate={openAllGamesPanel}
              onOpenFavorites={openFavoritesPanel}
            />
          </div>
        )}

        {/* ── Drawer panels ────────────────────────────────────────
            All drawers mount inside this content column (left edge =
            just right of the rail). Each panel stays mounted while
            in the dock so its async work (search debounce, polling
            fetches) keeps running while minimized.

            Reserve room at the bottom for the taskbar when at least
            one panel is docked, so drawers don't overlap their own
            minimized chips. */}
        {!isTheatreMode && (
          <MultiViewDrawers
            panels={panels}
            panelCallbacks={panelCallbacks}
            picks={picks}
            feeds={feeds}
            drawerTopGap={drawerTopGap}
            drawerBottomGap={drawerBottomGap}
            tickerHeight={tickerHeight}
            isPanelMounted={isPanelMounted}
            isPanelOpen={isPanelOpen}
            getPanel={getPanel}
            restorePanel={restorePanel}
            closePanel={closePanel}
            pickerState={pickerState}
            sessionId={sessionId}
            handleSearchClose={handleSearchClose}
            onSearchFromPicker={onSearchFromPicker}
            pickerFocusRef={pickerFocusRef}
            favorites={favorites}
            favoritesLoading={favoritesLoading}
            isFavorite={isFavorite}
            toggleFavorite={toggleFavorite}
            removeFavorite={removeFavorite}
            reorderFavorites={reorderFavorites}
            handlePlayFavorite={handlePlayFavorite}
            streams={streams}
            autoFillSettings={autoFillSettings}
            setAutoFillSettings={setAutoFillSettings}
            blacklistedChannels={blacklistedChannels}
            removeFromBlacklist={removeFromBlacklist}
            layoutMode={layoutMode}
            setLayoutMode={setLayoutMode}
            toggleTicker={toggleTicker}
            isTheatreMode={isTheatreMode}
            setTheatreMode={setTheatreMode}
          />
        )}
      </div>

      {/* ─── Live-chatter feed ───────────────────────────────────────
          Opens BESIDE the grid as a real flex sibling of the content
          column, so the videos shrink to make room instead of being
          covered (unlike the DrawerShell overlays). Lets you watch the
          show and read the #OPLive chatter at the same time. Only in
          this multiview display; hidden in theatre mode. */}
      {!isTheatreMode && feedPanel.open && (
        <OPLiveFeedPanel
          tags={feedPanel.tags}
          onChangeTags={setFeedTags}
          width={feedPanel.width}
          onResize={setFeedWidth}
          onClose={closeFeedPanel}
          bottomGap={tickerHeight}
        />
      )}

      {/* Exit theatre — only visible while in theatre mode. */}
      {isTheatreMode && (
        <button
          onClick={() => setTheatreMode(false)}
          className="fixed top-4 right-4 z-50 flex items-center justify-center w-10 h-10 rounded-lg border border-slate-700 bg-slate-900/90 text-slate-300 transition hover:bg-slate-800 hover:text-slate-100 shadow-2xl"
          title="Exit theatre mode"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      )}

      {/* ─── Global confirm/palette overlays (not part of dock) ─── */}
      <ConfirmModal
        isOpen={showClearConfirm}
        onClose={() => setShowClearConfirm(false)}
        onConfirm={clearAll}
        title="Clear All Streams"
        message={`Are you sure you want to remove all ${streams.length} stream${streams.length !== 1 ? 's' : ''} from Multi-View?`}
        confirmText="Clear All"
        cancelText="Cancel"
        variant="danger"
      />

      <CommandPalette
        isOpen={palette.isOpen}
        onClose={palette.close}
        commands={commands}
      />

      {/* Live scores ticker (bottom edge, position: bottom) */}
      {autoFillSettings.showLiveScoresTicker && (
        <LiveScoresTicker
          position="bottom"
          updateInterval={60000}
          onEventClick={handleTickerEventClick}
        />
      )}
    </div>
  );
};

export default MultiViewPage;
