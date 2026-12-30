import React, { useState, useEffect } from 'react';
import { clear, peek } from '../../utils/handOff';
import StreamDiagnosticsModal from '../../components/StreamDiagnosticsModal';
import DomainSection from './DomainSection';
import { useTestResults } from './useTestResults';
import { useAppContext } from '../../contexts/AppContext';
import { getAccountLabel } from './utils';
import BulkDeleteModal from './BulkDeleteModal';
import TopAccountsDock from './TopAccounts';
import { readView, saveView } from './views/ViewSwitch';
import { ServerListHeader } from './views/ServerLine';
import HealthMap from './views/HealthMap';
import ServerSplit from './views/ServerSplit';
import NotificationBridge from './components/NotificationBridge';
import RefreshSummaryBanner from './components/RefreshSummaryBanner';
import PageHeader from './components/PageHeader';
import FilterBar from './components/FilterBar';
import useFirstScreen from '../../utils/useFirstScreen';
import { LoadingState, ErrorState, EmptyState, BucketEmptyState } from './components/PageStates';
import { useSortPrefs } from './hooks/useSortPrefs';
import { useSources } from './hooks/useSources';
import { useSourceBuckets } from './hooks/useSourceBuckets';
import { useBulkDelete } from './hooks/useBulkDelete';
import { useStreamTests } from './hooks/useStreamTests';
import { useRefreshRun } from './hooks/useRefreshRun';
import { useAccountRefresh } from './hooks/useAccountRefresh';

/**
 * My IPTVs management page.
 *
 * The Add-IPTV-Source modal used to live inside this component. It got
 * lifted to AppLayout so a bulk-add can be minimized and survive page
 * navigation. We now refresh our local `sources` list whenever the
 * global `sourceListRevision` counter bumps (incremented by the modal
 * when a source is added / a bulk batch finishes).
 */
const MyIPTVs = ({
  onViewChannels: onViewChannelsProp,
}) => {
  const { sourceListRevision, bumpSourceListRevision, setShowAddModal } = useAppContext();
  const limit = useFirstScreen(); // servers drawn with the page; the rest follow
  const [notification, setNotification] = useState(null);
  const [diagnosticsModal, setDiagnosticsModal] = useState({ isOpen: false, diagnostics: null, sourceName: '' });

  // Which health bucket the list is filtered to. Not persisted: the page
  // should open showing everything, and the summary banner is what routes the
  // user to Failing after a refresh.
  const [activeTab, setActiveTab] = useState(() => peek('accounts') || 'all'); // the dashboard may ask for some
  useEffect(() => { clear('accounts'); }, []);

  // Sort state — global default + per-domain overrides (persisted).
  const {
    globalSortKey,
    setGlobalSortKey,
    domainSortKeys,
    sortKeyForDomain,
    setSortForDomain,
    resetAllDomainSortOverrides,
  } = useSortPrefs();

  // Persisted stream-test results keyed by source id. Survives navigation +
  // page refresh via localStorage so runs are still visible when the user
  // comes back to this page.
  const {
    results: testResults,
    setResult: setTestResult,
    setPendingResult: setPendingTestResult,
    removeResults: removeTestResults,
  } = useTestResults();
  const {
    sources, setSources, loading, error, loadSources, handleEditNickname, handleDelete,
  } = useSources({ setNotification, removeTestResults, bumpSourceListRevision });
  // Servers (one line each, the default), Map or Split; remembered.
  const [view, setViewState] = useState(readView);
  const setView = (v) => { saveView(v); setViewState(v); };
  const [hoveredMode, setHoveredMode] = useState(null);

  const {
    topAccountsKey,
    bucketOf,
    tabCounts,
    visibleSources,
    expiringSoonCount,
    throttleReadyInMs,
    throttleHeld,
    domainGroups,
    estimateSeconds,
  } = useSourceBuckets({ sources, testResults, activeTab });

  // ── Bucket-wide actions ─────────────────────────────────────────────
  // Both operate on exactly what the active tab is showing, so the tab is the
  // scope for testing and deleting as well as refreshing.
  const {
    bulkDelete,
    setBulkDelete,
    bulkDeleting,
    bulkDeleteProgress,
    bulkDeleteElapsedMs,
    handleBulkDeleteConfirmed,
  } = useBulkDelete({ handleDelete, setNotification });

  const { bulkTesting, handleTestVisible, handleTestStreams } = useStreamTests({
    sources,
    visibleSources,
    activeTab,
    bucketOf,
    setTestResult,
    setPendingTestResult,
    removeTestResults,
    setNotification,
    setDiagnosticsModal,
  });

  // Load sources on mount + whenever the global AddSourceModal bumps
  // the revision counter (a new single-source add, or each bulk-added
  // source completing). This is how source-list updates flow from the
  // global modal into this page now that the modal no longer renders
  // here.
  useEffect(() => {
    loadSources();
  }, [sourceListRevision]);

  const {
    isRefreshingAll,
    refreshProgress,
    sourceRefreshStatus,
    setSourceRefreshStatus,
    refreshingMode,
    refreshSummary,
    setRefreshSummary,
    refreshingScope,
    activeRun,
    cancelRefresh,
    handleRefreshAll,
  } = useRefreshRun({ sources, setSources });

  const { handleRefreshAccountInfo, handleEditCredentials } = useAccountRefresh({
    sources,
    setSources,
    setSourceRefreshStatus,
    setNotification,
    loadSources,
    bumpSourceListRevision,
  });

  const handleViewChannels = (source) => {
    if (onViewChannelsProp) {
      onViewChannelsProp(source);
    }
  };

  // "Now: host" in the status line → that account's row, wherever it is.
  const jumpToSource = (sourceId) => {
    const find = () => document.querySelector(`[data-source-id="${sourceId}"]`);
    const go = (el) => {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-emerald-400/70');
      setTimeout(() => el.classList.remove('ring-2', 'ring-emerald-400/70'), 2500);
    };
    const el = find();
    if (el) return go(el);
    setActiveTab('all'); // it may be filtered out
    setTimeout(() => { const again = find(); if (again) go(again); }, 300);
  };

  return (
    <div className="space-y-6">
      {/* Notification routed through showToast (components/Toast.jsx):
          everything lands in the Activity log, and only failures or
          messages with an action pop. Renders nothing locally. This
          effect fires when setNotification(...) is called from any of
          the handlers and forwards it. */}
      <NotificationBridge notification={notification} onConsumed={() => setNotification(null)} />


      {/* Refresh Summary Banner — see RefreshSummaryBanner. */}
      {refreshSummary && (
        <RefreshSummaryBanner
          refreshSummary={refreshSummary}
          tabCounts={tabCounts}
          setActiveTab={setActiveTab}
          setRefreshSummary={setRefreshSummary}
        />
      )}

      {/* Header */}
      <PageHeader
        globalSortKey={globalSortKey}
        setGlobalSortKey={setGlobalSortKey}
        domainSortKeys={domainSortKeys}
        resetAllDomainSortOverrides={resetAllDomainSortOverrides}
        refreshBank={{
          visibleSources,
          throttleHeld,
          refreshingMode,
          isRefreshingAll,
          refreshProgress,
          handleRefreshAll,
          setHoveredMode,
          cancelRefresh,
        }}
        setShowAddModal={setShowAddModal}
      />

      {/* Top accounts: the best accounts right now, pinned while the list scrolls. */}
      {!loading && !error && sources.length > 0 && (
        <div className="sticky top-0 z-20 mt-5">
          <TopAccountsDock
            changeKey={topAccountsKey}
            onJump={jumpToSource}
            getSource={(id) => sources.find((s) => s.id === id)}
            onView={(id) => { const src = sources.find((s) => s.id === id); if (src) handleViewChannels(src); }}
          />
        </div>
      )}

      {/* Status filter — scopes everything below it, including the refresh
          bank above (see FilterBar). */}
      {!loading && !error && sources.length > 0 && (
        <FilterBar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          tabCounts={tabCounts}
          view={view}
          setView={setView}
          activeRun={activeRun}
          jumpToSource={jumpToSource}
          visibleSources={visibleSources}
          hoveredMode={hoveredMode}
          estimateSeconds={estimateSeconds}
          throttleReadyInMs={throttleReadyInMs}
          expiringSoonCount={expiringSoonCount}
          handleTestVisible={handleTestVisible}
          bulkTesting={bulkTesting}
          isRefreshingAll={isRefreshingAll}
          setBulkDelete={setBulkDelete}
          domainGroups={domainGroups}
        />
      )}

      <BulkDeleteModal
        open={!!bulkDelete}
        tabLabel={activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}
        sources={bulkDelete?.sources || []}
        groups={bulkDelete?.groups || []}
        deleting={bulkDeleting}
        progress={bulkDeleteProgress}
        elapsedMs={bulkDeleteElapsedMs}
        onCancel={() => { if (!bulkDeleting) setBulkDelete(null); }}
        onConfirm={handleBulkDeleteConfirmed}
      />

      {/* Loading state */}
      {loading && <LoadingState />}

      {/* Error state */}
      {error && <ErrorState error={error} loadSources={loadSources} />}

      {/* Empty state */}
      {!loading && !error && sources.length === 0 && <EmptyState setShowAddModal={setShowAddModal} />}

      {/* Bucket is empty — a distinct state from "no sources at all". */}
      {!loading && !error && sources.length > 0 && visibleSources.length === 0 && (
        <BucketEmptyState
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          sources={sources}
          expiringSoonCount={expiringSoonCount}
        />
      )}

      {/* Sources: Servers (one line per server), Map or Split. Every view shows
          the same DomainSection per server, so actions behave the same everywhere. */}
      {!loading && !error && visibleSources.length > 0 && (() => {
        const sectionFor = (group, variant = 'card') => (
              <DomainSection
                key={group.key}
                variant={variant}
                group={group}
                sortKey={sortKeyForDomain(group.key)}
                sortInheritsGlobal={!domainSortKeys[group.key]}
                globalSortKey={globalSortKey}
                onChangeSort={(k) => setSortForDomain(group.key, k)}
                sourceRefreshStatus={sourceRefreshStatus}
                testResults={testResults}
                onSetTestResult={setTestResult}
                onSetPendingTestResult={setPendingTestResult}
                onRemoveTestResults={removeTestResults}
                onEdit={handleEditNickname}
                onDelete={handleDelete}
                onViewChannels={handleViewChannels}
                onRefreshAccountInfo={handleRefreshAccountInfo}
                onRefreshSource={(source, mode) => handleRefreshAll([source], `account:${source.id}`, mode, getAccountLabel(source))}
                onRefreshAllInGroup={() => handleRefreshAll(group.sources, group.key)}
                onCancelRefresh={cancelRefresh}
                // Only the card whose refresh is in flight shows the
                // progress pill. Other cards see `isRefreshingAll`
                // (which globally serializes refresh calls) reflected
                // as `disabled` so they can't fire a parallel refresh,
                // but they keep their "Refresh all" label intact.
                isRefreshingThisGroup={refreshingScope === group.key || refreshingScope === 'all'}
                isRefreshingAny={isRefreshingAll || throttleHeld}
                refreshProgress={refreshProgress}
                onEditCredentials={handleEditCredentials}
                onTestStreams={handleTestStreams}
                onShowDiagnostics={(source, diagnostics) => {
                  setDiagnosticsModal({
                    isOpen: true,
                    diagnostics,
                    sourceName: source.nickname || source.name || 'Source',
                  });
                }}
              />
        );
        if (view === 'map') {
          return <div className="mt-4"><HealthMap groups={domainGroups} refreshStatus={sourceRefreshStatus} testResults={testResults} renderSelected={(g) => sectionFor(g)} /></div>;
        }
        if (view === 'split') {
          return <div className="mt-4"><ServerSplit groups={domainGroups} refreshStatus={sourceRefreshStatus} testResults={testResults} renderSelected={(g) => sectionFor(g)} /></div>;
        }
        return (
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-800/80 bg-slate-950/40">
            <ServerListHeader />
            {domainGroups.slice(0, limit).map((group) => sectionFor(group, 'line'))}
          </div>
        );
      })()}

      {/* Stream Diagnostics Modal */}
      <StreamDiagnosticsModal
        isOpen={diagnosticsModal.isOpen}
        onClose={() => setDiagnosticsModal({ isOpen: false, diagnostics: null, sourceName: '' })}
        diagnostics={diagnosticsModal.diagnostics}
        sourceName={diagnosticsModal.sourceName}
      />
    </div>
  );
};

export default MyIPTVs;
