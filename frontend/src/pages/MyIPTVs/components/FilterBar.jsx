import React from 'react';
import SourceFilterTabs from '../SourceFilterTabs';
import RefreshRunLine from '../RefreshRunLine';
import ViewSwitch from '../views/ViewSwitch';

const formatWait = (ms) => {
  const mins = Math.ceil(ms / 60000);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
};

const formatDuration = (sec) => {
  if (sec < 60) return `${Math.max(1, Math.round(sec))}s`;
  const mins = Math.round(sec / 60);
  if (mins < 60) return `~${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `~${h}h ${m}m` : `~${h}h`;
};

// Status filter — sits under the header because it scopes everything
// below it, including the emerald refresh bank above: selecting a tab
// narrows what ALL / CHANNELS / MOVIES / SERIES will refresh. That is
// the whole point of the control. Rechecking only the failed sources is
// "pick Failing, press ALL" rather than a second row of buttons.
const FilterBar = ({
  activeTab,
  setActiveTab,
  tabCounts,
  view,
  setView,
  activeRun,
  jumpToSource,
  visibleSources,
  hoveredMode,
  estimateSeconds,
  throttleReadyInMs,
  expiringSoonCount,
  handleTestVisible,
  bulkTesting,
  isRefreshingAll,
  setBulkDelete,
  domainGroups,
}) => (
  <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
    {/* Five tabs measure 427px against ~358px of phone width, so the strip
        scrolls below sm and the selected tab is pulled into view. The edge
        fade is what tells the user there is more to the right; above sm the
        strip fits (574px in >=608px) and the mask is removed so the last
        tab is not dimmed for no reason. */}
    <div className="max-w-full overflow-x-auto [mask-image:linear-gradient(to_right,black_88%,transparent)] sm:[mask-image:none]">
    <SourceFilterTabs
      value={activeTab}
      onChange={setActiveTab}
      counts={tabCounts}
    />
    </div>
    <ViewSwitch value={view} onChange={setView} className="order-last sm:ml-auto" />

    {/* Scope + cost live on this line, not hanging off the toolbar. It is
        already the page's slot for contextual text, it is left-aligned
        against the tabs that set the scope, and it leaves the header a
        single row of controls that share one vertical centre. Throttle
        and expiry guidance outrank the estimate on those two tabs. */}
    {activeRun && <RefreshRunLine run={activeRun} onJumpToSource={jumpToSource} />}
    {!activeRun && !(activeTab === 'throttled' || activeTab === 'expired') && visibleSources.length > 0 && (
      <p className="text-xs text-slate-500">
        Refresh{' '}
        <span className="font-mono tabular-nums text-slate-300">{visibleSources.length}</span>
        {activeTab !== 'all' ? ` ${activeTab}` : ''}
        {' '}{visibleSources.length === 1 ? 'source' : 'sources'}
        {' · '}
        <span className="text-slate-300">
          {(() => {
            const m = hoveredMode || 'all';
            return m === 'all' ? 'Everything' : m === 'series' ? 'TV Series' : m.charAt(0).toUpperCase() + m.slice(1);
          })()}
        </span>
        {' takes '}
        <span className="font-mono tabular-nums text-slate-300">
          {formatDuration(estimateSeconds(hoveredMode || 'all'))}
        </span>
      </p>
    )}

    {(activeTab === 'throttled' || activeTab === 'expired') && (
      <p className="text-xs text-slate-400">
        {activeTab === 'throttled' && throttleReadyInMs > 0 ? (
          <>
            Providers throttle by host and clear on their own. Retrying now extends the block
            {' — '}
            <span className="font-mono tabular-nums text-amber-300">
              ready in {formatWait(throttleReadyInMs)}
            </span>.
          </>
        ) : activeTab === 'expired' ? (
          <>
            Subscription end date has passed. Refresh to pick up a renewal
            {expiringSoonCount > 0 && (
              <>
                {' — '}
                <span className="font-mono tabular-nums text-violet-300">{expiringSoonCount}</span>
                {' '}more {expiringSoonCount === 1 ? 'expires' : 'expire'} within 14 days
              </>
            )}.
          </>
        ) : null}
      </p>
    )}

    {/* Bucket-wide actions. Test is an emerald outline like the per-host
        Test all; Remove stays quiet and only tints red on hover, the same
        way the per-host delete does — destructive controls here are
        reachable, never eye-catching. */}
    {activeTab !== 'all' && visibleSources.length > 0 && (
      <div className="flex items-center gap-2 sm:ml-auto">
        <button
          type="button"
          onClick={handleTestVisible}
          disabled={bulkTesting || isRefreshingAll}
          className={[
            'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold',
            'transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70',
            bulkTesting
              ? 'border-blue-500/40 bg-blue-500/10 text-blue-200'
              : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300 hover:border-emerald-500/50 hover:bg-emerald-500/15',
            isRefreshingAll && !bulkTesting ? 'opacity-40 cursor-not-allowed' : '',
          ].filter(Boolean).join(' ')}
        >
          {bulkTesting ? (
            <>
              <svg className="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
              <span className="font-mono tabular-nums">Testing</span>
            </>
          ) : (
            <>
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              Test all <span className="font-mono tabular-nums">{visibleSources.length}</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => setBulkDelete({ sources: visibleSources, groups: domainGroups })}
          disabled={bulkTesting || isRefreshingAll}
          className={[
            'inline-flex items-center gap-1.5 rounded-lg border border-slate-700/70 bg-slate-900/40 px-3 py-1.5 text-xs font-semibold text-slate-400',
            'transition-colors duration-150 hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-200',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/70',
            bulkTesting || isRefreshingAll ? 'opacity-40 cursor-not-allowed' : '',
          ].filter(Boolean).join(' ')}
        >
          <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
          Remove all <span className="font-mono tabular-nums">{visibleSources.length}</span>
        </button>
      </div>
    )}
  </div>
);

export default FilterBar;
