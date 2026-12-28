import React, { Suspense } from 'react';
import lazyPage from '../../utils/lazyPage';
import { useAppContext } from '../../contexts/AppContext';
import { useAuth } from '../../contexts/AuthContext';
import Sidebar from '../../Sidebar';
import MobileNav from './MobileNav';
import SessionDebugger from '../SessionDebugger';
import { ServerStatusModal } from '../modals/ServerStatusModal';
import { LoadingPickerModal } from '../modals/LoadingPickerModal';
import { UserBadge } from '../AuthWrapper';
// Loaded on demand (2026-11-26): TheatreView brings the player and hls.js (512 KB), the
// add-source modal brings bulk add and file drop (~110 KB). Neither is needed to show a page.
const TheatreView = lazyPage(() => import('../../TheatreView'));
const AddSourceModal = lazyPage(() => import('../modals/AddSourceModal'));

export function AppLayout({ children, fetchCategoriesFromApi, onExitTheatre, onEpgMatch }) {
  const {
    sessionId,
    showSidebar,
    setShowSidebar,
    activeTab,
    totalChannels,
    categories,
    matchedChannels,
    totalMatches,
    epgSources,
    userSources,
    sessionDebuggerOpen,
    setSessionDebuggerOpen,
    showServerStatus,
    setShowServerStatus,
    backgroundLoadings,
    setBackgroundLoadings,
    showLoadingPicker,
    setShowLoadingPicker,
    showAddModal,
    setShowAddModal,
    setActiveTab,
    isTheatreMode,
    selectedChannel,
  } = useAppContext();

  // Drop a single stuck "loading" entry. Used by the bubble's
  // hover-popup dismiss buttons. The backend may or may not still
  // be working in the background — we only clear our local tracking,
  // which is what was making the bubble appear forever after the
  // SSE pipe dropped a 'complete' event.
  const clearBackgroundLoading = (sessionIdToClear) => {
    setBackgroundLoadings((prev) => {
      const next = new Map(prev);
      next.delete(sessionIdToClear);
      return next;
    });
  };
  const clearAllBackgroundLoading = () => setBackgroundLoadings(new Map());

  const { user, isAuthenticated: authIsAuthenticated } = useAuth();

  const handleReset = () => {
    window.location.reload();
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 font-sans text-slate-100">
      {isTheatreMode && activeTab === 'player' && (
        <Suspense fallback={null}>
        <TheatreView
          sessionId={sessionId}
          selectedChannel={selectedChannel}
          matchedChannels={matchedChannels}
          onEpgMatch={onEpgMatch}
          onExitTheatre={onExitTheatre}
        />
        </Suspense>
      )}

      {/* Global header removed — chrome lives in the sidebar's bottom
          cap. Pages render their own contextual toolbars when they
          need page-specific actions (e.g. Channels' "Reload" button). */}

      <div className="relative flex flex-1 min-h-0">
        {!isTheatreMode && (
          // Phones get MobileNav (bottom bar) instead of the rail.
          <div className="hidden md:flex">
          <Sidebar
            showSidebar={showSidebar}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            handleReset={handleReset}
            totalChannels={totalChannels}
            categoryCount={categories.length}
            matchedChannelCount={Object.keys(matchedChannels).length}
            totalMatchesCount={totalMatches}
            epgSourceCount={epgSources.length}
            userSourcesCount={userSources.length}
            sessionId={sessionId}
            user={authIsAuthenticated ? user : null}
            onOpenSessionDebugger={() => setSessionDebuggerOpen(true)}
            onOpenServerStatus={() => setShowServerStatus(true)}
            onHide={() => setShowSidebar(false)}
          />
          </div>
        )}

        {/* Floating "show sidebar" tab — appears on the left edge when
            the sidebar is hidden so the user can always bring it back.
            Designed as a slim half-pill so it's discoverable but
            doesn't compete with content. */}
        {!isTheatreMode && !showSidebar && (
          <button
            type="button"
            onClick={() => setShowSidebar(true)}
            className="group absolute left-0 top-3 z-40 hidden md:flex h-9 w-5 items-center justify-center rounded-r-md bg-slate-900/85 ring-1 ring-slate-800/80 backdrop-blur-sm text-slate-400 hover:w-7 hover:bg-cyan-500/15 hover:text-cyan-200 hover:ring-cyan-500/30 transition-all focus:outline-none focus:ring-1 focus:ring-cyan-500/50"
            title="Show sidebar"
            aria-label="Show sidebar"
          >
            <svg className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        )}

        <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden bg-slate-950 pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0">
          {children}
        </main>
      </div>
      {!isTheatreMode && (
        <MobileNav
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          counts={{ totalChannels, matchedChannelCount: Object.keys(matchedChannels).length, totalMatchesCount: totalMatches, epgSourceCount: epgSources.length, userSourcesCount: userSources.length }}
        />
      )}

      {backgroundLoadings.size > 0 && (
        <div
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-50 cursor-pointer group md:bottom-6 md:right-6"
          onClick={() => {
            if (backgroundLoadings.size === 1) {
              setActiveTab('myiptvs');
              setShowAddModal(true);
            } else {
              setShowLoadingPicker(true);
            }
          }}
          title={`${backgroundLoadings.size} source${backgroundLoadings.size > 1 ? 's' : ''} loading - click to view`}
        >
          <div className="relative">
            <div className="absolute inset-0 bg-blue-500 rounded-full animate-ping opacity-75"></div>

            <div className="relative bg-gradient-to-br from-blue-500 to-blue-600 rounded-full p-3 shadow-lg border border-blue-400/30 transition-all duration-200 group-hover:scale-110 group-hover:shadow-xl">
              <svg className="w-6 h-6 text-white animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>

              {backgroundLoadings.size > 1 && (
                <div className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold rounded-full w-5 h-5 flex items-center justify-center border-2 border-slate-900">
                  {backgroundLoadings.size}
                </div>
              )}

              {/* Hover popover — bumped to group-hover/focus-within
                  so the dismiss buttons inside don't dismiss the
                  popup the moment the mouse leaves the bubble. */}
              <div className="absolute bottom-full right-0 mb-2 hidden group-hover:block w-80 pointer-events-auto">
                <div className="bg-slate-800 text-white text-xs rounded-lg shadow-xl border border-slate-600 max-h-80 overflow-hidden flex flex-col">
                  {/* Header strip — title + global dismiss-all when
                      more than one entry is stuck. */}
                  <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-700/80 bg-slate-900/40">
                    <div className="font-semibold text-[12px]">
                      {backgroundLoadings.size === 1 ? 'Background Loading' : `${backgroundLoadings.size} Sources Loading`}
                    </div>
                    {backgroundLoadings.size > 1 && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); clearAllBackgroundLoading(); }}
                        title="Dismiss all tracking — work may still be running in the background"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono uppercase tracking-[0.14em] text-slate-400 hover:bg-rose-500/15 hover:text-rose-200 transition"
                      >
                        Dismiss all
                      </button>
                    )}
                  </div>

                  {/* Per-entry list. Each row has a small × that
                      drops just that sessionId so the user can
                      surgically clear a single stuck entry. */}
                  <div className="px-3 py-2 space-y-2 overflow-y-auto">
                    {Array.from(backgroundLoadings.values()).map((loading) => (
                      <div
                        key={loading.sessionId}
                        className="group/row flex items-start gap-2 border-t border-slate-700/60 pt-2 first:border-t-0 first:pt-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-blue-300 mb-0.5 truncate">{loading.sourceName}</div>
                          <div className="text-slate-300 text-[11px] break-words">
                            {loading.status || 'Processing…'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); clearBackgroundLoading(loading.sessionId); }}
                          title="Dismiss this loading indicator. The backend may still be working — this just clears the UI bubble."
                          className="flex-shrink-0 inline-flex items-center justify-center w-5 h-5 rounded text-slate-500 hover:bg-rose-500/15 hover:text-rose-200 transition"
                        >
                          <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Footer hint */}
                  <div className="px-3 py-2 text-slate-400 text-[10px] border-t border-slate-700 leading-relaxed">
                    {backgroundLoadings.size === 1
                      ? 'Click bubble to view details. Click × to dismiss if it\'s stuck.'
                      : 'Click bubble to pick a source. Click × on a row to dismiss it.'}
                  </div>
                  <div className="absolute top-full right-6 w-0 h-0 border-l-4 border-r-4 border-t-4 border-transparent border-t-slate-800"></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Global Add-IPTV-Source modal. Mounted at the layout level so a
          minimized bulk-add survives navigation to other pages. */}
      <Suspense fallback={null}><AddSourceModal /></Suspense>

      <LoadingPickerModal
        isOpen={showLoadingPicker}
        onClose={() => setShowLoadingPicker(false)}
        backgroundLoadings={backgroundLoadings}
      />

      <SessionDebugger
        isOpen={sessionDebuggerOpen}
        onClose={() => setSessionDebuggerOpen(false)}
      />

      <ServerStatusModal
        isOpen={showServerStatus}
        onClose={() => setShowServerStatus(false)}
      />
    </div>
  );
}
