import React, { useState } from 'react';
import EpgRefreshModal from '../EpgRefreshModal';
import apiClient from '../../utils/apiClient';
import { formatNumber, pickNumeric, formatDateTime } from './sourceNumbers';
import useEpgRefresh from './useEpgRefresh';
import SourceDialogs from './SourceDialogs';
import SourceCard from './SourceCard';

const EpgSourcesSummary = ({ sources = [], onSourcesUpdated }) => {
  const [refreshingSource, setRefreshingSource] = useState(null); // Track which individual source is refreshing
  const [statusModal, setStatusModal] = useState({ show: false, type: 'success', message: '', details: null });
  const [deletingSource, setDeletingSource] = useState(null); // Track which source is being deleted
  const [confirmDelete, setConfirmDelete] = useState(null); // Show confirmation modal for delete
  const {
    refreshing, showRefreshModal, refreshProgress, refreshEpgData, closeRefreshModal
  } = useEpgRefresh({ sources, onSourcesUpdated });

  if (!sources.length) {
    return (
      <>
        <EpgRefreshModal
          isOpen={showRefreshModal}
          onClose={closeRefreshModal}
          progress={refreshProgress}
        />
        <section className="rounded-2xl border border-slate-800/70 bg-slate-950/70 p-4 shadow-2xl shadow-slate-950/40 sm:rounded-3xl sm:p-8">
          <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h3 className="text-2xl font-semibold text-slate-100">Current EPG Sources</h3>
              <p className="mt-1 text-sm text-slate-400">
                No EPG sources loaded yet. Add a source to generate guide data for your channels.
              </p>
            </div>
            <button
              onClick={refreshEpgData}
              disabled={refreshing}
              className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2 text-sm font-semibold text-white transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 focus:ring-offset-slate-950 ${
                refreshing
                  ? 'cursor-wait bg-slate-700/70'
                  : 'bg-blue-600 hover:bg-blue-500 hover:shadow-lg hover:shadow-blue-900/40'
              }`}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={refreshing ? 'animate-spin' : ''}
              >
                <path d="M23 4v6h-6"></path>
                <path d="M1 20v-6h6"></path>
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10"></path>
                <path d="M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
              </svg>
              {refreshing ? 'Refreshing…' : 'Refresh EPG Sources'}
            </button>
          </header>
        </section>
      </>
    );
  }

  // Calculate stats
  const activeSources = sources.filter(s => s.enabled !== false);
  const disabledSources = sources.filter(s => s.enabled === false);
  const sourcesWithData = sources.filter(s => {
    const channels = pickNumeric(s, ['channelCount', 'channel_count', 'channels']);
    const programs = pickNumeric(s, ['programCount', 'program_count', 'programs', 'program_total']);
    return channels > 0 || programs > 0;
  });

  const totals = sources.reduce(
    (acc, source) => {
      // Only count enabled sources in totals
      if (source.enabled !== false) {
        acc.channels += pickNumeric(source, ['channelCount', 'channel_count', 'channels']);
        acc.programs += pickNumeric(source, ['programCount', 'program_count', 'programs', 'program_total']);
      }
      return acc;
    },
    { channels: 0, programs: 0 }
  );

  const averageChannels = activeSources.length > 0 ? Math.round(totals.channels / activeSources.length) : 0;
  const averageProgramsPerChannel =
    totals.channels > 0 ? Math.round(totals.programs / totals.channels) : 0;

  // Find most recent update
  const mostRecentUpdate = sources.reduce((latest, source) => {
    const updated = source.last_updated || source.lastUpdated || source.updatedAt || source.updated_at;
    if (!updated) return latest;
    const date = new Date(updated);
    if (!latest || date > latest) return date;
    return latest;
  }, null);

  // Refresh individual source
  const refreshSingleSource = async (sourceUrl) => {
    try {
      setRefreshingSource(sourceUrl);

      const response = await apiClient.post('/epg-refresh/source', {
        url: sourceUrl
      });

      if (response.data.success) {
        console.log(`[EPG] Successfully refreshed source: ${sourceUrl}`);

        // Show success modal
        setStatusModal({
          show: true,
          type: 'success',
          message: 'EPG Source Refreshed Successfully',
          details: {
            channels: response.data.channelCount || 0,
            programs: response.data.programCount || 0
          }
        });

        // Trigger sources list refresh
        window.dispatchEvent(new CustomEvent('epgSourcesUpdated', {
          detail: { timestamp: Date.now() }
        }));

        if (onSourcesUpdated) {
          onSourcesUpdated();
        }
      }
    } catch (error) {
      console.error(`[EPG] Error refreshing source:`, error);

      // Show error modal
      setStatusModal({
        show: true,
        type: 'error',
        message: 'Failed to Refresh EPG Source',
        details: {
          error: error.response?.data?.error || error.message
        }
      });
    } finally {
      setRefreshingSource(null);
    }
  };

  // Delete user EPG source
  const deleteUserSource = async (source) => {
    try {
      setDeletingSource(source.id);

      // Extract the numeric ID from the source ID (e.g., "user_1" -> "1")
      const sourceId = source.id.replace('user_', '');

      const response = await apiClient.delete(`/user-epg-sources/${sourceId}`);

      if (response.data.success) {
        console.log(`[EPG] Successfully deleted source: ${source.name}`);

        // Show success modal
        setStatusModal({
          show: true,
          type: 'success',
          message: 'EPG Source Deleted Successfully',
          details: {
            name: source.name
          }
        });

        // Trigger sources list refresh
        window.dispatchEvent(new CustomEvent('epgSourcesUpdated', {
          detail: { timestamp: Date.now() }
        }));

        if (onSourcesUpdated) {
          onSourcesUpdated();
        }
      }
    } catch (error) {
      console.error(`[EPG] Error deleting source:`, error);

      // Show error modal
      setStatusModal({
        show: true,
        type: 'error',
        message: 'Failed to Delete EPG Source',
        details: {
          error: error.response?.data?.error || error.message
        }
      });
    } finally {
      setDeletingSource(null);
      setConfirmDelete(null);
    }
  };

  return (
    <>
      <EpgRefreshModal
        isOpen={showRefreshModal}
        onClose={closeRefreshModal}
        progress={refreshProgress}
      />

      <SourceDialogs
        statusModal={statusModal}
        setStatusModal={setStatusModal}
        confirmDelete={confirmDelete}
        setConfirmDelete={setConfirmDelete}
        deleteUserSource={deleteUserSource}
        deletingSource={deletingSource}
      />

      <section className="rounded-2xl border border-slate-800/70 bg-slate-950/70 p-4 shadow-2xl shadow-slate-950/40 sm:rounded-3xl sm:p-8">
        <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h3 className="text-2xl font-semibold text-slate-100">Current EPG Sources</h3>
            <p className="mt-1 text-sm text-slate-400">
              Monitor source health and refresh whenever your guide data needs an update.
            </p>
          </div>
          <button
            onClick={refreshEpgData}
            disabled={refreshing}
            className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2 text-sm font-semibold text-white transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 focus:ring-offset-slate-950 ${
              refreshing
                ? 'cursor-wait bg-slate-700/70'
                : 'bg-blue-600 hover:bg-blue-500 hover:shadow-lg hover:shadow-blue-900/40'
            }`}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={refreshing ? 'animate-spin' : ''}
            >
              <path d="M23 4v6h-6"></path>
              <path d="M1 20v-6h6"></path>
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10"></path>
              <path d="M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
            </svg>
            {refreshing ? 'Refreshing…' : 'Refresh EPG Sources'}
          </button>
        </header>

        <div className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5 shadow-inner shadow-slate-950/30">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-slate-500">Active Sources</p>
            <p className="mt-3 text-3xl font-semibold text-slate-100">
              {formatNumber(activeSources.length)}
              {disabledSources.length > 0 && (
                <span className="ml-1 text-base font-medium text-slate-500">
                  /{formatNumber(sources.length)}
                </span>
              )}
            </p>
            {disabledSources.length > 0 && (
              <p className="mt-2 text-xs text-slate-500">{disabledSources.length} disabled</p>
            )}
          </div>
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5 shadow-inner shadow-slate-950/30">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-slate-500">Total Channels</p>
            <p className="mt-3 text-3xl font-semibold text-slate-100">{formatNumber(totals.channels)}</p>
          </div>
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5 shadow-inner shadow-slate-950/30">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-slate-500">Total Programs</p>
            <p className="mt-3 text-3xl font-semibold text-slate-100">{formatNumber(totals.programs)}</p>
          </div>
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5 shadow-inner shadow-slate-950/30">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-slate-500">Avg Programs/Channel</p>
            <p className="mt-3 text-3xl font-semibold text-slate-100">{formatNumber(averageProgramsPerChannel)}</p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-4 rounded-2xl border border-slate-800/70 bg-slate-900/60 p-4 text-sm text-slate-300 sm:mt-8 sm:gap-6 sm:p-6">
          <p className="flex items-center gap-2">
            <span className="text-slate-400">Sources with data:</span>
            <span className="font-semibold text-slate-100">{sourcesWithData.length}</span>
            <span className="text-slate-500">of {activeSources.length}</span>
          </p>
          {mostRecentUpdate && (
            <p className="flex items-center gap-2">
              <span className="text-slate-400">Last refreshed:</span>
              <span className="font-medium text-slate-100">{formatDateTime(mostRecentUpdate)}</span>
            </p>
          )}
          <p className="flex items-center gap-2">
            <span className="text-slate-400">Avg channels/source:</span>
            <span className="font-medium text-slate-100">{formatNumber(averageChannels)}</span>
          </p>
        </div>

        <h4 className="mt-10 text-lg font-semibold text-slate-200">Source Details</h4>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {sources.map((source, index) => (
            <SourceCard
              key={source.id || source.url || index}
              refreshing={refreshing}
              source={source}
              refreshSingleSource={refreshSingleSource}
              refreshingSource={refreshingSource}
              setConfirmDelete={setConfirmDelete}
              deletingSource={deletingSource}
            />
          ))}
        </div>
      </section>
    </>
  );
};

export default EpgSourcesSummary;
