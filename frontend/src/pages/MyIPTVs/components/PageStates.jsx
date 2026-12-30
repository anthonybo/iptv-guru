import React from 'react';

// Loading state
export const LoadingState = () => (
  <div className="load-late flex items-center justify-center py-12">
    <div className="text-center">
      <div className="inline-block w-8 h-8 border-2 border-blue-500/30 border-t-blue-500 rounded-full animate-spin mb-3"></div>
      <p className="text-sm text-slate-400">Loading sources...</p>
    </div>
  </div>
);

// Error state
export const ErrorState = ({ error, loadSources }) => (
  <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4">
    <div className="flex items-start gap-3">
      <svg className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
      <div className="flex-1">
        <h3 className="text-sm font-semibold text-red-200 mb-1">Error</h3>
        <p className="text-sm text-red-100/80">{error}</p>
      </div>
      <button
        onClick={loadSources}
        className="text-sm text-red-300 hover:text-red-200 underline"
      >
        Retry
      </button>
    </div>
  </div>
);

// Empty state
export const EmptyState = ({ setShowAddModal }) => (
  <div className="rounded-xl border-2 border-dashed border-slate-700 bg-slate-900/30 p-12 text-center">
    <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-slate-800 text-slate-500 mb-4">
      <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
      </svg>
    </div>
    <h3 className="text-lg font-semibold text-slate-200 mb-2">No IPTV sources yet</h3>
    <p className="text-sm text-slate-400 mb-4">Add an IPTV source to get started</p>
    <button
      onClick={() => setShowAddModal(true)}
      className="inline-flex items-center gap-2 rounded-xl border border-blue-500/40 bg-blue-500/20 px-4 py-2.5 text-sm font-medium text-blue-100 hover:bg-blue-500/30 transition-colors"
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
      </svg>
      Add IPTV Source
    </button>
  </div>
);

// Bucket is empty — a distinct state from "no sources at all". Reaching
// zero Failing is the outcome the user is working toward, so it reads as
// a result rather than a blank panel.
export const BucketEmptyState = ({ activeTab, setActiveTab, sources, expiringSoonCount }) => (
  <div className="mt-4 rounded-xl border border-slate-700/70 bg-slate-900/30 px-6 py-10 text-center">
    {activeTab === 'failing' ? (
      <>
        <h3 className="text-base font-semibold text-emerald-100">Nothing is failing</h3>
        <p className="mt-1.5 text-sm text-slate-400">
          All <span className="font-mono tabular-nums text-slate-200">{sources.length}</span> sources
          last refreshed without an error.
        </p>
      </>
    ) : activeTab === 'expired' ? (
      <>
        <h3 className="text-base font-semibold text-slate-100">Nothing has expired</h3>
        <p className="mt-1.5 text-sm text-slate-400">
          {expiringSoonCount > 0 ? (
            <>
              <span className="font-mono tabular-nums text-slate-200">{expiringSoonCount}</span>
              {' '}{expiringSoonCount === 1 ? 'subscription expires' : 'subscriptions expire'} within 14 days.
            </>
          ) : (
            <>Every subscription with an end date is still in date.</>
          )}
        </p>
      </>
    ) : activeTab === 'throttled' ? (
      <>
        <h3 className="text-base font-semibold text-slate-100">No providers are throttling you</h3>
        <p className="mt-1.5 text-sm text-slate-400">
          Hosts land here when they answer a refresh with a rate limit. They clear on their own.
        </p>
      </>
    ) : (
      <>
        <h3 className="text-base font-semibold text-slate-100">No working sources</h3>
        <p className="mt-1.5 text-sm text-slate-400">
          Every source last refreshed with an error or a throttle. Check Failing to see what happened.
        </p>
      </>
    )}
    <button
      type="button"
      onClick={() => setActiveTab('all')}
      className="mt-4 inline-flex items-center rounded-lg border border-slate-600/70 bg-slate-800/50 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors duration-150 hover:bg-slate-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/70"
    >
      Show all sources
    </button>
  </div>
);
