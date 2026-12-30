import React, { Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import lazyPage, { preloadPages } from './utils/lazyPage';
import PageLoading, { PageOnItsWay } from './components/PageLoading';
import { AppProvider, useAppContext } from './contexts/AppContext';
import { useAppSession } from './hooks/useAppSession';
import { useAppEPG } from './hooks/useAppEPG';
import { useAppChannels } from './hooks/useAppChannels';
import { usePageTracking } from './hooks/usePageTracking';
import { AppLayout } from './components/layout/AppLayout';
import { ToastContainer } from './components/Toast';
import TestRunDrawer from './components/TestRunDrawer';
import iptvSourcesService from './services/iptvSourcesService';

// Each page is its own chunk, loaded when first opened (2026-11-26): the app was one
// 2.6 MB script, with hls.js (512 KB), Multi-View (421 KB) and the dashboard charts
// (362 KB) parsed on every start whatever page was open.
const ChannelsView = lazyPage(() => import('./components/ChannelsView'));
const WatchPage = lazyPage(() => import('./components/Watch/WatchPage'));
const CouchGuide = lazyPage(() => import('./components/Guide/CouchGuide'));
const TvLists = lazyPage(() => import('./pages/TvLists/TvLists'));
const GuideFixDrawer = lazyPage(() => import('./components/EpgMatcher/GuideFixDrawer'));
const LiveEventsView = lazyPage(() => import('./LiveEventsView'));
const MultiViewPage = lazyPage(() => import('./MultiViewPage'));
const DashboardView = lazyPage(() => import('./DashboardView'));
const Guides = lazyPage(() => import('./pages/Guides/Guides'));
const Storage = lazyPage(() => import('./pages/Storage/Storage'));
const MyIPTVs = lazyPage(() => import('./pages/MyIPTVs/MyIPTVs'));
const VodPage = lazyPage(() => import('./pages/VOD/VodPage'));

// Likeliest first.
const PAGES = [CouchGuide, ChannelsView, LiveEventsView, VodPage, WatchPage, MultiViewPage, MyIPTVs, TvLists, Guides, DashboardView, Storage];

const TAB_LABELS = {
  guide: 'Guide', channels: 'Channels', liveevents: 'Live Events', multiview: 'Multi-View', dashboard: 'Dashboard', myiptvs: 'My IPTVs', movies: 'Movies', series: 'Series', tvlists: 'TV Lists', epg: 'EPG', storage: 'Storage'
};

function AppContent() {
  const {
    sessionId,
    activeTab,
    setActiveTab,
    selectedChannel,
    setSelectedChannel,
    matchedChannels,
    userSources,
    setUserSources,
    selectedSourceFilter,
    setSelectedSourceFilter,
    backgroundLoadings,
    setBackgroundLoadings,
    showLoadingPicker,
    setShowLoadingPicker,
    showAddModal,
    setShowAddModal,
    isTheatreMode,
    setIsTheatreMode,
    categories,
  } = useAppContext();

  // The page on screen. It follows activeTab (what was clicked, lit up in the menu at once) when that page's
  // code is here and it has been drawn: until then the page you were on stays, so there is one change, not three.
  const shownTab = useDeferredValue(activeTab);

  // Initialize session (CRITICAL - must be called!)
  useAppSession();

  // Track page views automatically for all tabs
  usePageTracking(activeTab);
  useEffect(() => preloadPages(PAGES), []);

  // Initialize hooks with side effects
  const { handleChannelSelect, fetchCategoriesFromApi } = useAppChannels();

  // The Watch page goes back to wherever it was opened from.
  const prevTabRef = useRef(activeTab);
  const [watchReturnTab, setWatchReturnTab] = useState('guide');
  useEffect(() => {
    if (activeTab === 'player' && prevTabRef.current !== 'player') setWatchReturnTab(prevTabRef.current || 'guide');
    prevTabRef.current = activeTab;
  }, [activeTab]);
  // A channel whose guide data the Watch page asked to fix.
  const [fixGuideChannel, setFixGuideChannel] = useState(null);
  // While the Watch page's video is in picture-in-picture it stays mounted
  // (hidden) on other tabs; unmounting it would end the floating window.
  const [watchPip, setWatchPip] = useState(false);
  const { handleEpgMatch, fetchMatchedChannels } = useAppEPG();

  // Load categories and matched channels when switching to relevant tabs
  useEffect(() => {
    const now = Date.now();
    const lastCategoryFetch = window.lastCategoryFetchTime || 0;
    const lastMatchesFetch = window.lastMatchesFetchTime || 0;
    const CACHE_LIFETIME = 60000; // 1 minute
    const MATCHES_CACHE_LIFETIME = 5 * 60 * 1000; // 5 minutes - reduced API calls from every 5s to 5min

    const loadDataIfNeeded = async () => {
      if (activeTab === 'channels' && sessionId) {
        if (categories.length === 0) {
          if (now - lastCategoryFetch > CACHE_LIFETIME) {
            console.log(`[App] Loading categories for session: ${sessionId}`);
            window.lastCategoryFetchTime = now;
            await fetchCategoriesFromApi(sessionId);
          }
        }

        // Only fetch matches if cache is expired (5 minutes)
        if (now - lastMatchesFetch > MATCHES_CACHE_LIFETIME) {
          console.log('[App] Refreshing matched channels for channels view (cache expired)');
          window.lastMatchesFetchTime = now;
          await fetchMatchedChannels();
        }
      }

      // Not for the Guide (2026-11-26): it reads /api/guide/lineup and never these matches; this
      // fetched a 185 KB payload (programs and all) on every Guide visit to build an id map.
      // Opening the player from the Guide fetches them below.

      if (activeTab === 'player') {
        // Always fetch matched channels for player view to ensure EPG data is available
        console.log('[App] Refreshing matched channels for player view');
        window.lastMatchesFetchTime = now;
        await fetchMatchedChannels();
      }
    };

    loadDataIfNeeded();
  }, [activeTab, sessionId, categories.length, fetchCategoriesFromApi, fetchMatchedChannels]);

  // Reconcile a stale source filter. When the selected source is
  // deleted (e.g. "Remove N" on a failing provider), userSources
  // refetches without it, but selectedSourceFilter still holds the
  // now-dead source object — so the Channels page sits empty, pinned
  // to a source that no longer exists. Fall back to "All sources"
  // when the selection isn't in the current list. Guarded on a
  // non-empty list so a transient empty refetch doesn't wrongly
  // clear a valid selection.
  useEffect(() => {
    if (!selectedSourceFilter || userSources.length === 0) return;
    const selId = String(selectedSourceFilter.id ?? selectedSourceFilter);
    const stillExists = userSources.some((s) => String(s.id) === selId);
    if (!stillExists) {
      console.warn(`[App] Selected source ${selId} no longer exists — resetting to All sources`);
      setSelectedSourceFilter(null);
    }
  }, [userSources, selectedSourceFilter, setSelectedSourceFilter]);

  // Render the active tab content
  const renderActiveTabContent = () => {
    switch (shownTab) {
      case 'channels':
        return (
          <ChannelsView
            sessionId={sessionId}
            onChannelSelect={handleChannelSelect}
            selectedChannel={selectedChannel}
            matchedChannels={matchedChannels}
            sourceFilter={selectedSourceFilter}
            availableSources={userSources}
            onSourceChange={(source) => setSelectedSourceFilter(source)}
          />
        );

      case 'guide':
        return (
          <CouchGuide onChannelSelect={handleChannelSelect} />
        );

      case 'liveevents':
        return (
          <LiveEventsView
            sessionId={sessionId}
            onNavigateToPlayer={(channel) => {
              setSelectedChannel({
                id: channel.id,
                name: channel.name,
                logo: channel.logo,
                url: channel.url,
                sourceId: channel.source_id,
                sourceType: channel.source_type,
                sourceUrl: channel.source_url,
                sourceUsername: channel.source_username,
                sourcePassword: channel.source_password,
                sourceMac: channel.source_mac,
                sourceName: channel.source_name
              });
              setActiveTab('player');
            }}
          />
        );

      case 'epg':
        return <Guides />;

      case 'player':
        return null; // rendered below, so picture-in-picture can outlive the tab

      case 'tvlists':
        return <TvLists sources={userSources} sessionId={sessionId} />;

      case 'myiptvs':
        return (
          <div className="px-6 py-8">
            <MyIPTVs
              onViewChannels={(source) => {
                setSelectedSourceFilter(source);
                setActiveTab('channels');
              }}
            />
          </div>
        );

      case 'multiview':
        return <MultiViewPage sessionId={sessionId} />;

      case 'movies':
        return <VodPage kind="movie" />;

      case 'series':
        return <VodPage kind="series" />;

      case 'storage':
        return <Storage />;

      case 'dashboard':
        return <DashboardView />;

      default:
        setActiveTab('myiptvs');
        return null;
    }
  };

  // Held between clicks: choosing a page must not first redraw the one being left.
  const page = useMemo(renderActiveTabContent,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownTab, sessionId, selectedChannel, matchedChannels, selectedSourceFilter, userSources, handleChannelSelect]);

  return (
    <AppLayout
      fetchCategoriesFromApi={fetchCategoriesFromApi}
      onExitTheatre={() => setIsTheatreMode(false)}
      onEpgMatch={handleEpgMatch}
    >
      {shownTab !== activeTab && <PageOnItsWay />}
      <Suspense fallback={<PageLoading />}>{page}</Suspense>
      {(shownTab === 'player' || watchPip) && (
        <div hidden={shownTab !== 'player'}>
          <Suspense fallback={<PageLoading />}>
          <WatchPage
            active={shownTab === 'player'}
            sessionId={sessionId}
            selectedChannel={selectedChannel}
            matchedChannels={matchedChannels}
            backLabel={TAB_LABELS[watchReturnTab] || 'Back'}
            onBack={() => setActiveTab(watchReturnTab || 'guide')}
            onTune={handleChannelSelect}
            onFixGuide={setFixGuideChannel}
            onPipChange={setWatchPip}
            onShow={() => setActiveTab('player')}
          />
          </Suspense>
        </div>
      )}
      {fixGuideChannel && (
        <Suspense fallback={null}>
          <GuideFixDrawer channel={fixGuideChannel} sessionId={sessionId} matchedChannels={matchedChannels}
            onEpgMatch={handleEpgMatch} onClose={() => setFixGuideChannel(null)} />
        </Suspense>
      )}
    </AppLayout>
  );
}

function App() {
  return (
    <AppProvider>
      <AppContent />
      <ToastContainer />
      {/* Above the router on purpose: a 51-source stream test outlives the page
          that started it, so the drawer follows the user across routes. */}
      <TestRunDrawer />
    </AppProvider>
  );
}

export default App;
