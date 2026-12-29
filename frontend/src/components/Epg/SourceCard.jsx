import React from 'react';
import { pickNumeric, formatNumber, formatDateTime } from './sourceNumbers';

const SourceCard = ({
  refreshing, source, refreshSingleSource, refreshingSource, setConfirmDelete, deletingSource
}) => {
  const statusStyles = {
    active: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
    disabled: 'border-slate-700 bg-slate-900/80 text-slate-400',
    pending: 'border-blue-500/40 bg-blue-500/15 text-blue-200',
    refreshing: 'border-blue-500/40 bg-blue-500/15 text-blue-200',
    complete: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
    failed: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
    offline: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
    unverified: 'border-yellow-500/40 bg-yellow-500/15 text-yellow-200',
    processing: 'border-blue-500/40 bg-blue-500/15 text-blue-200',
  };

  const channels = pickNumeric(source, ['channelCount', 'channel_count', 'channels']);
  const programs = pickNumeric(source, ['programCount', 'program_count', 'programs', 'program_total']);
  const lastUpdated = source.last_updated || source.lastUpdated || source.updatedAt || source.updated_at;

  // Determine source status
  let statusKey = 'active';
  let statusLabel = 'Active';

  if (source.enabled === false) {
    statusKey = 'disabled';
    statusLabel = 'Disabled';
  } else if (refreshing) {
    // During refresh, don't show failed/offline status
    // Sources are temporarily at 0 while being processed
    if (channels > 0 || programs > 0) {
      statusKey = 'active';
      statusLabel = 'Active';
    } else {
      statusKey = 'processing';
      statusLabel = 'Processing';
    }
  } else if (channels === 0 && programs === 0) {
    // Check if it was recently updated but still has no data (failed)
    const updated = lastUpdated ? new Date(lastUpdated) : null;
    const now = new Date();
    const hoursSinceUpdate = updated ? (now - updated) / (1000 * 60 * 60) : null;

    if (hoursSinceUpdate !== null && hoursSinceUpdate < 24) {
      statusKey = 'failed';
      statusLabel = 'Failed';
    } else {
      statusKey = 'offline';
      statusLabel = 'Offline';
    }
  } else if (source.verified === false) {
    statusKey = 'unverified';
    statusLabel = 'Unverified';
  }

  return (
    <article
      className={`min-w-0 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5 shadow-lg shadow-slate-950/20 transition-colors hover:border-slate-700 hover:bg-slate-900 ${
        statusKey === 'disabled' ? 'opacity-60' : ''
      }`}
    >
      <header className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-100">
            {source.name || source.title || 'Unnamed Source'}
          </p>
          {source.url && (
            <p className="mt-1 break-all text-xs font-mono text-slate-500">
              {source.url}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => refreshSingleSource(source.url)}
            disabled={refreshing || refreshingSource === source.url}
            className={`rounded-lg p-1.5 transition-colors ${
              refreshingSource === source.url
                ? 'cursor-wait text-blue-400'
                : refreshing
                ? 'cursor-not-allowed text-slate-600'
                : 'text-slate-400 hover:bg-slate-800 hover:text-blue-400'
            }`}
            title="Refresh this source"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={refreshingSource === source.url ? 'animate-spin' : ''}
            >
              <path d="M23 4v6h-6"></path>
              <path d="M1 20v-6h6"></path>
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10"></path>
              <path d="M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
            </svg>
          </button>
          {source.isUserSource && (
            <button
              onClick={() => setConfirmDelete(source)}
              disabled={refreshing || deletingSource === source.id}
              className={`rounded-lg p-1.5 transition-colors ${
                deletingSource === source.id
                  ? 'cursor-wait text-rose-400'
                  : refreshing
                  ? 'cursor-not-allowed text-slate-600'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-rose-400'
              }`}
              title="Delete this source"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 6h18"></path>
                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
                <line x1="10" y1="11" x2="10" y2="17"></line>
                <line x1="14" y1="11" x2="14" y2="17"></line>
              </svg>
            </button>
          )}
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[0.65rem] font-semibold uppercase tracking-wide ${
              statusStyles[statusKey] || statusStyles.active
            }`}
          >
            {statusLabel}
          </span>
        </div>
      </header>
      {source.notes && statusKey !== 'active' && (
        <p className="mb-3 text-xs italic text-slate-500">{source.notes}</p>
      )}
      <dl className="flex items-center justify-between text-xs text-slate-400">
        <div>
          <dt className="font-medium text-slate-500">Channels</dt>
          <dd className="text-slate-200">{formatNumber(channels)}</dd>
        </div>
        <div className="text-right">
          <dt className="font-medium text-slate-500">Programs</dt>
          <dd className="text-slate-200">{formatNumber(programs)}</dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-slate-500">
        Last updated: <span className="text-slate-300">{formatDateTime(lastUpdated)}</span>
      </p>
    </article>
  );
};

export default SourceCard;
