import React, { useState } from 'react';
import IPTVPlayer from '../../IPTVPlayer';
import { formatProgramTime, programDate } from './programTime';

const ChannelDetailDrawer = ({ channel, epgData, loadingEpg, sessionId, onClose, onNavigateToPlayer, onFixGuide }) => {
  const [showPip, setShowPip] = useState(false);
  const [showScrollToNow, setShowScrollToNow] = useState(false);
  const epgContainerRef = React.useRef(null);
  const currentProgramRef = React.useRef(null);
  const hasAutoScrolledRef = React.useRef(false);

  const isProgramCurrent = (program) => {
    const now = new Date();
    return now >= programDate(program.start) && now <= programDate(program.stop);
  };

  const scrollToCurrentProgram = () => {
    if (epgContainerRef.current) {
      const container = epgContainerRef.current;

      if (currentProgramRef.current) {
        // Scroll to current program if it exists
        const programElement = currentProgramRef.current;
        const containerHeight = container.clientHeight;
        const programTop = programElement.offsetTop;
        const programHeight = programElement.clientHeight;
        const scrollPosition = programTop - (containerHeight / 2) + (programHeight / 2);

        container.scrollTo({
          top: Math.max(0, scrollPosition),
          behavior: 'smooth'
        });
      } else {
        // No current program found - find the next upcoming program or scroll to top
        const now = new Date();
        let firstUpcomingIndex = -1;
        let lastPastIndex = -1;

        for (let i = 0; i < epgData.length; i++) {
          const program = epgData[i];
          const startTime = programDate(program.start);
          const stopTime = programDate(program.stop);

          if (stopTime < now) {
            lastPastIndex = i;
          } else if (startTime > now && firstUpcomingIndex === -1) {
            firstUpcomingIndex = i;
            break;
          }
        }

        // Scroll to the transition point between past and upcoming
        const targetIndex = firstUpcomingIndex !== -1 ? firstUpcomingIndex : lastPastIndex;

        if (targetIndex > 0) {
          const programElements = container.querySelectorAll('.epg-program');

          if (programElements[targetIndex]) {
            const programElement = programElements[targetIndex];
            const containerHeight = container.clientHeight;
            const programTop = programElement.offsetTop;
            const programHeight = programElement.clientHeight;
            const scrollPosition = programTop - (containerHeight / 3);

            container.scrollTo({
              top: Math.max(0, scrollPosition),
              behavior: 'smooth'
            });
          }
        }
      }

      setShowScrollToNow(false);
    }
  };

  // Auto-scroll to current program when drawer opens
  React.useEffect(() => {
    if (!loadingEpg && epgData.length > 0 && !hasAutoScrolledRef.current) {
      // Small delay to ensure DOM is ready
      setTimeout(() => {
        scrollToCurrentProgram();
        hasAutoScrolledRef.current = true;
      }, 300);
    }
  }, [loadingEpg, epgData]);

  // Reset auto-scroll flag when drawer closes/opens
  React.useEffect(() => {
    hasAutoScrolledRef.current = false;
  }, [channel]);

  // Detect when user scrolls away from current program
  const handleScroll = () => {
    if (currentProgramRef.current && epgContainerRef.current) {
      const container = epgContainerRef.current;
      const programElement = currentProgramRef.current;

      const containerTop = container.scrollTop;
      const containerBottom = containerTop + container.clientHeight;
      const programTop = programElement.offsetTop;
      const programBottom = programTop + programElement.clientHeight;

      // Show button if current program is not visible
      const isVisible = programTop >= containerTop && programBottom <= containerBottom;
      setShowScrollToNow(!isVisible);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/50"
        onClick={onClose}
      />

      {/* Drawer */}
      <div className="relative flex flex-col h-full w-full max-w-2xl border-l border-slate-800 bg-slate-950 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="sticky top-0 z-10 border-b border-slate-800 bg-slate-950/95">
          <div className="flex items-center justify-between p-6">
            <div className="flex items-center gap-4">
              {channel.logo && (
                <div className="h-16 w-16 flex-shrink-0 overflow-hidden rounded-lg bg-slate-800">
                  <img src={channel.logo} alt={channel.name} className="h-full w-full object-cover" />
                </div>
              )}
              <div>
                <h2 className="text-2xl font-bold text-slate-100">{channel.name || channel.iptv_channel_name}</h2>
                <div className="mt-1 flex items-center gap-2 text-sm text-slate-400">
                  <span className="rounded bg-slate-800 px-2 py-0.5">{channel.group_title || 'Uncategorized'}</span>
                  {channel.source_name && (
                    <span className="rounded bg-purple-900/30 px-2 py-0.5 text-purple-300">
                      {channel.source_name}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <button
              onClick={onClose}
              className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
            >
              <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Action Buttons */}
          <div className="flex gap-3 px-6 pb-4">
            <button
              onClick={() => setShowPip(!showPip)}
              className={`flex flex-1 items-center justify-center gap-2 rounded-lg border px-4 py-3 font-semibold transition ${
                showPip
                  ? 'border-blue-700 bg-blue-600 text-white hover:bg-blue-500'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="10" strokeWidth="2" />
                <polygon points="10 8 16 12 10 16 10 8" fill="currentColor" />
              </svg>
              {showPip ? 'Hide Stream' : 'Test Stream'}
            </button>
            <button
              onClick={onFixGuide}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-3 font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
              Fix guide data
            </button>
            <button
              onClick={onNavigateToPlayer}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-3 font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <polygon points="6 4 20 12 6 20 6 4" strokeWidth="2" strokeLinejoin="round" />
              </svg>
              Watch
            </button>
          </div>

          {/* PIP Player */}
          {showPip && (
            <div className="border-t border-slate-800 bg-slate-900/50 px-6 py-4">
              <div className="rounded-lg" style={{ minHeight: '400px' }}>
                <IPTVPlayer
                  sessionId={sessionId}
                  selectedChannel={{
                    id: channel.iptv_channel_id,
                    name: channel.name || channel.iptv_channel_name,
                    logo: channel.logo,
                    url: channel.url
                  }}
                  playbackMethod="mpegts-player"
                  matchedChannels={{}}
                  theatreMode={false}
                />
              </div>
            </div>
          )}
        </div>

        {/* EPG Programs */}
        <div className="relative flex flex-col flex-1 overflow-hidden">
          <div className="flex items-center justify-between p-6 pb-4 border-b border-slate-800">
            <h3 className="text-lg font-bold text-slate-100">Program Guide</h3>
            {showScrollToNow && (
              <button
                onClick={scrollToCurrentProgram}
                className="flex items-center gap-2 rounded-lg border border-blue-700 bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-blue-500"
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Scroll to Now
              </button>
            )}
          </div>

          {loadingEpg ? (
            <div className="flex-1 flex items-center justify-center text-slate-400">Loading EPG data...</div>
          ) : epgData.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-8 text-center text-slate-400">
                <svg className="mx-auto h-12 w-12 text-slate-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                <p className="mt-3">No EPG data available for this channel</p>
                <p className="mt-1 text-sm">Try changing the EPG match to get program information</p>
              </div>
            </div>
          ) : (
            <div
              ref={epgContainerRef}
              onScroll={handleScroll}
              className="flex-1 overflow-y-auto p-6 space-y-2"
            >
              {epgData.map((program, index) => {
                const isCurrentProgram = isProgramCurrent(program);

                return (
                  <div
                    key={`${program.start}-${index}`}
                    ref={isCurrentProgram ? currentProgramRef : null}
                    className={`epg-program rounded-lg border p-4 transition ${
                      isCurrentProgram
                        ? 'border-blue-700 bg-blue-900/20 ring-2 ring-blue-500/50'
                        : 'border-slate-800 bg-slate-900/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          {isCurrentProgram && (
                            <span className="flex items-center gap-1 rounded bg-blue-600 px-2 py-0.5 text-xs font-semibold text-white">
                              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                              LIVE NOW
                            </span>
                          )}
                          <h4 className="font-semibold text-slate-100">{program.title}</h4>
                        </div>
                        {program.description && (
                          <p className="mt-2 text-sm text-slate-400">{program.description}</p>
                        )}
                        {program.category && (
                          <span className="mt-2 inline-block rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-400">
                            {program.category}
                          </span>
                        )}
                      </div>
                      <div className="flex-shrink-0 text-right text-sm text-slate-400">
                        <div>{formatProgramTime(program.start)}</div>
                        <div className="text-slate-600">to</div>
                        <div>{formatProgramTime(program.stop)}</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChannelDetailDrawer;
