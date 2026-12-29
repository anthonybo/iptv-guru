import React from 'react';

const EditorHeader = ({
  channels, categories, publishing, handleRefreshLiveEvents, refreshingLiveEvents, setShowPublishModal,
  setViewMode, viewMode
}) => {
  return (
    <div className="border-b border-slate-800 bg-slate-950/50 px-4 py-4 sm:px-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">IPTV Editor</h1>
          <p className="mt-1 text-sm text-slate-400">
            Customize channels, categories, and EPG data before publishing
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <span className="rounded-full bg-blue-500/20 px-3 py-1 text-sm font-semibold text-blue-300">
            {channels.length} channels
          </span>
          <span className="rounded-full bg-purple-500/20 px-3 py-1 text-sm font-semibold text-purple-300">
            {categories.length} categories
          </span>
          <button
            onClick={handleRefreshLiveEvents}
            disabled={refreshingLiveEvents}
            className="flex items-center gap-2 rounded-xl bg-blue-500/20 px-4 py-2.5 text-sm font-medium text-blue-300 transition-all hover:bg-blue-500/30 disabled:opacity-50"
          >
            <svg
              className={`h-4 w-4 ${refreshingLiveEvents ? 'animate-spin' : ''}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0118.8-4.3M22 12.5a10 10 0 01-18.8 4.2" />
            </svg>
            {refreshingLiveEvents ? 'Refreshing...' : 'Refresh Live Events'}
          </button>
          <button
            onClick={() => setShowPublishModal(true)}
            disabled={publishing || channels.length === 0}
            className="flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 font-semibold text-white transition hover:bg-green-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {publishing ? (
              <>
                <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                Publishing...
              </>
            ) : (
              <>
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                Publish Updates
              </>
            )}
          </button>
        </div>
      </div>

      {/* View Mode Tabs */}
      <div className="mt-4 flex gap-2">
        <button
          onClick={() => setViewMode('channels')}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            viewMode === 'channels'
              ? 'bg-blue-500/20 text-blue-300'
              : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
          }`}
        >
          Channels
        </button>
        <button
          onClick={() => setViewMode('categories')}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            viewMode === 'categories'
              ? 'bg-blue-500/20 text-blue-300'
              : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
          }`}
        >
          Categories
        </button>
        <button
          onClick={() => setViewMode('epg')}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
            viewMode === 'epg'
              ? 'bg-blue-500/20 text-blue-300'
              : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
          }`}
        >
          EPG Data
        </button>
      </div>
    </div>
  );
};

export default EditorHeader;
