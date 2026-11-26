import React from 'react';

// Refresh Summary Banner — three states:
//   all-good (green), some rate-limited (amber, transient),
//   some failed (still amber/red). Rate-limited is amber not
//   red because the data is intact and the failure is upstream
//   throttling, not an account problem.
const RefreshSummaryBanner = ({ refreshSummary, tabCounts, setActiveTab, setRefreshSummary }) => (
  <div className={`rounded-xl border px-4 py-3 mb-4 ${
    refreshSummary.failCount === 0 && (refreshSummary.rateLimitedCount || 0) === 0
      ? 'bg-emerald-900/50 border-emerald-500/40 text-emerald-100'
      : 'bg-amber-900/50 border-amber-500/40 text-amber-100'
  }`}>
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-3">
        {refreshSummary.failCount === 0 && (refreshSummary.rateLimitedCount || 0) === 0 ? (
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ) : (
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        )}
        <span className="font-medium">
          {refreshSummary.interrupted ? 'Refresh interrupted by a server restart (the rest resumes on its own)'
            : refreshSummary.wasCancelled ? 'Refresh cancelled' : 'Refresh complete'} in {refreshSummary.duration}s:
          {' '}{refreshSummary.successCount} succeeded
          {refreshSummary.rateLimitedCount > 0 && (
            <span className="text-amber-300">, {refreshSummary.rateLimitedCount} rate-limited (provider throttling — try again in a few minutes)</span>
          )}
          {refreshSummary.skippedCount > 0 && (
            <span className="text-slate-300">, {refreshSummary.skippedCount} skipped (host no longer exists)</span>
          )}
          {refreshSummary.cancelledCount > 0 && (
            <span className="text-slate-300">, {refreshSummary.cancelledCount} not reached</span>
          )}
          {refreshSummary.failCount > 0 && <span className="text-red-300">, {refreshSummary.failCount} failed</span>}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {/* The summary used to state a failure count and stop, leaving the
            user to hunt for red rows across every domain card. These hand
            the run's outcome straight to the bucket that holds it. */}
        {tabCounts.failing > 0 && (
          <button
            type="button"
            onClick={() => { setActiveTab('failing'); setRefreshSummary(null); }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-2.5 py-1.5 text-xs font-medium text-red-100 transition-colors duration-150 hover:bg-red-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/70"
          >
            Review failing
            <span className="font-mono tabular-nums">{tabCounts.failing}</span>
          </button>
        )}
        {tabCounts.throttled > 0 && (
          <button
            type="button"
            onClick={() => { setActiveTab('throttled'); setRefreshSummary(null); }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-100 transition-colors duration-150 hover:bg-amber-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
          >
            View throttled
            <span className="font-mono tabular-nums">{tabCounts.throttled}</span>
          </button>
        )}
      <button
        onClick={() => setRefreshSummary(null)}
        className="text-current opacity-70 hover:opacity-100 transition-opacity p-1"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
      </div>
    </div>
  </div>
);

export default RefreshSummaryBanner;
