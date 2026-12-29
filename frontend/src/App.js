import React, { Suspense, useEffect, useRef, useState } from 'react';
import lazyPage from './utils/lazyPage';
import { AppProvider, useAppContext } from './contexts/AppContext';
import { useAppSession } from './hooks/useAppSession';
import { useAppEPG } from './hooks/useAppEPG';
import { useAppChannels } from './hooks/useAppChannels';
import { usePageTracking } from './hooks/usePageTracking';
import { AppLayout } from './components/layout/AppLayout';
import { ToastContainer } from './components/Toast';
import TestRunDrawer from './components/TestRunDrawer';
import iptvSourcesService from './services/iptvSourcesService';
import apiClient from './utils/apiClient';
import { copyToClipboard as copyText } from './utils/copyToClipboard';

// Each page is its own chunk, loaded when first opened (2026-11-26): the app was one
// 2.6 MB script, with hls.js (512 KB), Multi-View (421 KB) and the dashboard charts
// (362 KB) parsed on every start whatever page was open.
const Configuration = lazyPage(() => import('./Configuration'));
const ChannelsView = lazyPage(() => import('./components/ChannelsView'));
const WatchPage = lazyPage(() => import('./components/Watch/WatchPage'));
const ResultView = lazyPage(() => import('./ResultView'));
const CouchGuide = lazyPage(() => import('./components/Guide/CouchGuide'));
const IPTVEditor = lazyPage(() => import('./IPTVEditor'));
const LiveEventsView = lazyPage(() => import('./LiveEventsView'));
const MultiViewPage = lazyPage(() => import('./MultiViewPage'));
const DashboardView = lazyPage(() => import('./DashboardView'));
const EpgSourcesSummary = lazyPage(() => import('./components/Epg/EpgSourcesSummary'));
const MyIPTVs = lazyPage(() => import('./pages/MyIPTVs/MyIPTVs'));
const VodPage = lazyPage(() => import('./pages/VOD/VodPage'));

const PageLoading = () => <div className="min-h-[40vh]" aria-busy="true" aria-label="Loading page" />;

const TAB_LABELS = {
  guide: 'Guide', channels: 'Channels', liveevents: 'Live Events', editor: 'IPTV Editor',
  multiview: 'Multi-View', dashboard: 'Dashboard', myiptvs: 'My IPTVs', movies: 'Movies', series: 'Series'
};

function AppContent() {
  const {
    sessionId,
    activeTab,
    setActiveTab,
    selectedChannel,
    setSelectedChannel,
    matchedChannels,
    setMatchedChannels,
    epgSources,
    userSources,
    setUserSources,
    selectedSourceFilter,
    setSelectedSourceFilter,
    loadingError,
    isGenerating,
    setIsGenerating,
    setStatus,
    setStatusType,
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

  // Initialize session (CRITICAL - must be called!)
  useAppSession();

  // Track page views automatically for all tabs
  usePageTracking(activeTab);

  // Initialize hooks with side effects
  const { handleLoad, handleChannelSelect, fetchCategoriesFromApi } = useAppChannels();

  // The Watch page goes back to wherever it was opened from.
  const prevTabRef = useRef(activeTab);
  const [watchReturnTab, setWatchReturnTab] = useState('guide');
  useEffect(() => {
    if (activeTab === 'player' && prevTabRef.current !== 'player') setWatchReturnTab(prevTabRef.current || 'guide');
    prevTabRef.current = activeTab;
  }, [activeTab]);
  // A channel whose guide data the Watch page asked the Editor to fix.
  const [fixGuideChannel, setFixGuideChannel] = useState(null);
  // While the Watch page's video is in picture-in-picture it stays mounted
  // (hidden) on other tabs; unmounting it would end the floating window.
  const [watchPip, setWatchPip] = useState(false);
  const { handleEpgMatch, handleEpgSourcesUpdated, fetchMatchedChannels } = useAppEPG();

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

  // Generate new XTREAM credentials
  const handleGenerate = async () => {
    setIsGenerating(true);
    setStatus('Generating new XTREAM credentials...');
    setStatusType('info');

    try {
      await apiClient.post('/generate', {
        sessionId,
        matchedChannels
      });
      setStatus('Generated new XTREAM credentials!');
      setStatusType('success');
      setActiveTab('publish');
    } catch (error) {
      setStatus(`Error: ${error.response?.data?.error || error.message}`);
      setStatusType('error');
    } finally {
      setIsGenerating(false);
    }
  };

  // Copy text to clipboard
  const copyToClipboard = async (text) => {
    if (await copyText(text)) {
      setStatus('Copied to clipboard');
      setStatusType('success');
      setTimeout(() => setStatus(''), 3000);
    } else {
      setStatus('Could not copy. Select the text and copy it by hand.');
      setStatusType('error');
    }
  };

  // Render the active tab content
  const renderActiveTabContent = () => {
    switch (activeTab) {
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
        return (
          <div className="space-y-6 px-4 py-6 sm:px-6 sm:py-8">
            <header className="space-y-2">
              <h2 className="text-3xl font-semibold text-slate-100">EPG Sources</h2>
              <p className="max-w-3xl text-sm text-slate-400">
                Review default sources from the backend and add provider-specific feeds without leaving this view.
                These sources populate guide data across the rest of the app.
              </p>
            </header>

            <div className="sm:rounded-3xl sm:border sm:border-slate-800/70 sm:bg-slate-950/70 sm:p-6 sm:shadow-2xl sm:shadow-slate-950/40">
              <EpgSourcesSummary sources={epgSources} onSourcesUpdated={handleEpgSourcesUpdated} />
            </div>

            <div className="sm:rounded-3xl sm:border sm:border-slate-800/70 sm:bg-slate-950/70 sm:p-6 sm:shadow-2xl sm:shadow-slate-950/40">
              <Configuration
                onLoad={handleLoad}
                error={loadingError}
                allowedTabs={['epg']}
                showFooter={false}
                showSummaryButton={false}
                heading="Add Or Refresh EPG Sources"
                description="Submit XMLTV or gzipped URLs to import or refresh guide data for this session."
              />
            </div>
          </div>
        );

      case 'player':
        return null; // rendered below, so picture-in-picture can outlive the tab

      case 'editor':
        return (
          <IPTVEditor
            sessionId={sessionId}
            matchedChannels={matchedChannels}
            onUpdateMatches={setMatchedChannels}
            onNavigateToPlayer={(channel) => {
              setSelectedChannel({
                id: channel.iptv_channel_id,
                name: channel.name || channel.iptv_channel_name,
                logo: channel.logo,
                url: channel.url,
                sourceId: channel.source_id, // or a guide fix from there saves the match without its account
                sourceName: channel.source_name
              });
              setActiveTab('player');
            }}
            fixGuideChannel={fixGuideChannel}
            onFixGuideClose={() => setFixGuideChannel(null)}
            onEpgMatch={handleEpgMatch}
          />
        );

      case 'publish':
        return (
          <ResultView
            onCopyToClipboard={copyToClipboard}
            onBackToPlayer={() => setActiveTab('player')}
            onGenerate={handleGenerate}
            isGenerating={isGenerating}
            matchedChannelsCount={Object.keys(matchedChannels).length}
          />
        );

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

      case 'dashboard':
        return <DashboardView />;

      default:
        setActiveTab('myiptvs');
        return null;
    }
  };

  return (
    <AppLayout
      fetchCategoriesFromApi={fetchCategoriesFromApi}
      onExitTheatre={() => setIsTheatreMode(false)}
      onEpgMatch={handleEpgMatch}
    >
      <Suspense fallback={<PageLoading />}>{renderActiveTabContent()}</Suspense>
      {(activeTab === 'player' || watchPip) && (
        <div hidden={activeTab !== 'player'}>
          <Suspense fallback={<PageLoading />}>
          <WatchPage
            active={activeTab === 'player'}
            sessionId={sessionId}
            selectedChannel={selectedChannel}
            matchedChannels={matchedChannels}
            backLabel={TAB_LABELS[watchReturnTab] || 'Back'}
            onBack={() => setActiveTab(watchReturnTab || 'guide')}
            onTune={handleChannelSelect}
            onFixGuide={(channel) => { setFixGuideChannel(channel); setActiveTab('editor'); }}
            onPipChange={setWatchPip}
            onShow={() => setActiveTab('player')}
          />
          </Suspense>
        </div>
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
