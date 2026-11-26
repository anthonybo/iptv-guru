import React from 'react';
import { formatRelativeTime } from '../utils';
import ProviderEpgPanel from './ProviderEpgPanel';

// Inline detail panel when expanded — shows the data that doesn't fit in one row.
const AccountDetails = ({
  source,
  testResult,
  location,
  accountStatusStr,
  bundledEpgView,
  isRefreshingBundledEpg,
  handleRefreshBundledEpg,
  onTestStreams,
  handleTest,
  isRefreshing,
  isTesting,
  showDeleteConfirm,
  setShowDeleteConfirm,
  isDeleting,
  handleDelete,
}) => (
  <div className="pl-8 pr-4 pb-4 pt-1 bg-slate-950/40 border-t border-slate-800/60">
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-3 text-sm">
      {source.username && (
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">Username</span>
          <span className="font-mono text-slate-200 truncate">{source.username}</span>
        </div>
      )}
      {source.password && (
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">Password</span>
          <span className="font-mono text-slate-200 truncate">{source.password}</span>
        </div>
      )}
      {source.mac_address && (
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">MAC</span>
          <span className="font-mono text-slate-200 truncate">{source.mac_address}</span>
        </div>
      )}
      {location && (
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">Server</span>
          <span className="text-slate-200 truncate">{location}</span>
        </div>
      )}
      {accountStatusStr && (
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">Account</span>
          <span className={`text-sm ${accountStatusStr === 'Active' ? 'text-emerald-300' : 'text-amber-300'}`}>
            {accountStatusStr}{source.is_trial === 1 ? ' · Trial' : ''}
          </span>
        </div>
      )}
      {source.last_successful_refresh && (
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">Last success</span>
          <span className="text-slate-300">{formatRelativeTime(source.last_successful_refresh)}</span>
        </div>
      )}
      {/* Why this row is the colour it is.
          "Failures" counts REFRESH failures and resets to 0 on a successful
          refresh — so a source can read "Account Active · Last success 2h ago"
          with no failures at all, and still be red because its STREAMS came
          back 0/5. Those are different questions (does the account API answer
          vs do the streams play), and showing only the first left the red dot
          unexplained. */}
      {testResult && ['failed', 'partial', 'error'].includes(testResult.status) && (
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">Streams</span>
          <span className={testResult.status === 'partial' ? 'text-amber-300' : 'text-red-300'}>
            {typeof testResult.passed === 'number' && typeof testResult.tested === 'number'
              ? `${testResult.passed}/${testResult.tested} played`
              : testResult.status}
            {testResult.testedAt ? ` · ${formatRelativeTime(testResult.testedAt)}` : ''}
          </span>
          {testResult.error && (
            <span className="mt-0.5 max-w-[22rem] truncate text-[11px] text-slate-500" title={testResult.error}>
              {testResult.error}
            </span>
          )}
        </div>
      )}
      {(source.failure_count || 0) > 0 && (
        <div className="flex flex-col">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600">Refresh failures</span>
          <span className={`${source.failure_count >= 3 ? 'text-red-300' : 'text-amber-300'}`}>
            {source.failure_count}× {source.last_failure_time ? `· last ${formatRelativeTime(source.last_failure_time)}` : ''}
          </span>
        </div>
      )}
    </div>

    {/* Provider EPG (bundled) — see ProviderEpgPanel. */}
    {(source.type === 'xtream' || source.type === 'm3u') && (
      <ProviderEpgPanel
        source={source}
        bundledEpgView={bundledEpgView}
        isRefreshingBundledEpg={isRefreshingBundledEpg}
        handleRefreshBundledEpg={handleRefreshBundledEpg}
      />
    )}

    {source.last_refresh_error && (
      <div className="mt-3 rounded-md border border-red-500/30 bg-red-500/5 px-3 py-2 text-xs text-red-200 font-mono leading-relaxed break-words">
        {source.last_refresh_error}
      </div>
    )}

    {onTestStreams && (
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); handleTest(); }}
          disabled={isRefreshing || isTesting}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-50"
        >
          {isTesting ? 'Testing…' : 'Test streams'}
        </button>
      </div>
    )}

    {showDeleteConfirm && (
      <div className={`mt-4 flex items-center gap-2 rounded-md border px-3 py-2 transition ${
        isDeleting
          ? 'border-red-500/60 bg-red-500/15'
          : 'border-red-500/40 bg-red-500/10'
      }`}>
        <span className="text-xs text-red-200 flex-1">
          {isDeleting ? 'Deleting account…' : 'Delete this account? This cannot be undone.'}
        </span>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); handleDelete(); }}
          disabled={isDeleting}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold text-white transition ${
            isDeleting
              ? 'bg-red-700/70 cursor-wait'
              : 'bg-red-500/80 hover:bg-red-500'
          }`}
        >
          {isDeleting && (
            <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
          )}
          {isDeleting ? 'Deleting…' : 'Delete'}
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setShowDeleteConfirm(false); }}
          disabled={isDeleting}
          className="inline-flex items-center rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1 text-xs text-slate-300 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Cancel
        </button>
      </div>
    )}
  </div>
);

export default AccountDetails;
