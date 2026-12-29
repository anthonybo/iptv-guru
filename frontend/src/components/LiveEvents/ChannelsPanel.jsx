import React from 'react';

/**
 * The channels that may carry the chosen event.
 */
const ChannelsPanel = ({
  handleCloseSidePanel, matchingChannels, selectedEvent, handleAutoTest, autoTesting, loadingChannels,
  pipChannel, multiviewStreams, handlePlayPip, handlePlayChannel
}) => {
  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 !m-0 bg-black/50 z-[70]"
        onClick={handleCloseSidePanel}
      />

      {/* Side Panel */}
      <div className="fixed right-0 top-0 bottom-0 !m-0 w-full sm:w-[700px] bg-slate-900 border-l border-slate-800 shadow-2xl z-[71] flex flex-col pb-[env(safe-area-inset-bottom)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 p-4">
          <div className="flex-1">
            <h3 className="text-lg font-semibold text-slate-100">
              Available Channels
              {matchingChannels.length > 0 && (
                <span className="ml-2 rounded-full bg-slate-800 px-2.5 py-0.5 text-sm font-medium text-slate-300">
                  {matchingChannels.length}
                </span>
              )}
            </h3>
            {selectedEvent && (
              <p className="mt-1 text-sm text-slate-400 line-clamp-2">
                {selectedEvent.event_name}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 ml-2">
            {matchingChannels.length > 0 && (
              <button
                onClick={handleAutoTest}
                disabled={autoTesting}
                className="rounded-lg p-2 text-purple-400 transition-colors hover:bg-purple-500/20 disabled:opacity-50"
                title={autoTesting ? 'Auto-Testing...' : 'Auto-Test All Channels'}
              >
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M10 8l6 4-6 4V8z" />
                </svg>
              </button>
            )}
            <button
              onClick={handleCloseSidePanel}
              className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-200"
              title="Close"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {loadingChannels ? (
            <div className="flex items-center justify-center py-12">
              <div className="text-center">
                <div className="mb-4 inline-block h-8 w-8 animate-spin rounded-full border-4 border-blue-500 border-r-transparent"></div>
                <p className="text-slate-400">Searching for channels...</p>
              </div>
            </div>
          ) : matchingChannels.length === 0 ? (
            <div className="rounded-xl border border-slate-800/70 bg-slate-950/40 p-8 text-center">
              <svg className="mx-auto mb-3 h-12 w-12 text-slate-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <path d="M16 16s-1.5-2-4-2-4 2-4 2M9 9h.01M15 9h.01" />
              </svg>
              <p className="text-slate-400">No matching channels found</p>
              <p className="mt-2 text-xs text-slate-500">
                Try adding more IPTV sources or check your channel names
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {matchingChannels.map((channel, index) => (
                <div
                  key={`${channel.source_id}_${channel.id}_${index}`}
                  className={`rounded-xl border p-3 transition-all ${
                    pipChannel?.id === channel.id && pipChannel?.sourceId === channel.source_id
                      ? 'border-purple-500 bg-purple-500/10 ring-2 ring-purple-500/20'
                      : 'border-slate-800/70 bg-slate-950/40'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    {channel.logo ? (
                      <img
                        src={channel.logo}
                        alt={channel.name}
                        className="h-10 w-10 rounded-lg object-cover"
                        onError={(e) => { e.target.style.display = 'none'; }}
                      />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-800">
                        <svg className="h-5 w-5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="2" y="3" width="20" height="14" rx="2" />
                          <line x1="8" y1="21" x2="16" y2="21" />
                          <line x1="12" y1="17" x2="12" y2="21" />
                        </svg>
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-slate-200 break-words">
                          {channel.name}
                        </p>
                        {channel.source_name && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 border text-[10px] font-semibold flex-shrink-0 ${
                              multiviewStreams.some(stream => stream.sourceId === channel.source_id)
                                ? 'bg-red-500/20 text-red-200 border-red-500/40'
                                : 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                            }`}
                            title={`IPTV Source: ${channel.source_name}${
                              multiviewStreams.some(stream => stream.sourceId === channel.source_id)
                                ? ' (Active in Multi-View)'
                                : ''
                            }`}
                          >
                            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                            </svg>
                            <span className="truncate max-w-[80px]">{channel.source_name}</span>
                          </span>
                        )}
                      </div>
                      {channel.category && (
                        <p className="text-xs text-slate-500 break-words">
                          {channel.category}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {/* Auto-test from here */}
                      <button
                        onClick={() => handleAutoTest(channel)}
                        disabled={autoTesting}
                        className={`rounded-lg p-2 transition-colors ${
                          autoTesting
                            ? 'text-slate-600 cursor-not-allowed'
                            : 'text-slate-400 hover:bg-slate-800 hover:text-purple-400'
                        }`}
                        title={autoTesting ? 'Auto-test in progress' : 'Auto-test from here'}
                      >
                        <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 5l7 7-7 7M5 5l7 7-7 7" />
                        </svg>
                      </button>

                      <button
                        onClick={() => handlePlayPip(channel)}
                        className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-purple-400"
                        title="Play in Picture-in-Picture"
                      >
                        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="2" y="3" width="20" height="14" rx="2" />
                          <rect x="13" y="12" width="7" height="6" rx="1" />
                        </svg>
                      </button>
                      <button
                        onClick={() => handlePlayChannel(channel)}
                        className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-blue-400"
                        title="Open in Full Player"
                      >
                        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <circle cx="12" cy="12" r="10" />
                          <polygon points="10 8 16 12 10 16 10 8" />
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
};

export default ChannelsPanel;
