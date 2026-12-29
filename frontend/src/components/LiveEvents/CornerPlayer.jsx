import React from 'react';
import VideoQualityBadge from '../VideoQualityBadge';
import IPTVPlayer from '../../IPTVPlayer';

const CornerPlayer = ({
  pipChannel, isInMultiview, pipVideoQuality, autoTesting, currentTestIndex, matchingChannels,
  handleNextChannel, handleStopAutoTest, handleAddToMultiview, handleClosePip, sessionId,
  setPipVideoQuality, handleStreamPlaying, handleStreamError
}) => {
  return (
    <div className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-50 w-[calc(100%-2rem)] sm:w-[500px] md:bottom-4 rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-3 py-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-medium text-slate-200">
              {pipChannel.name}
            </p>
            {pipChannel.sourceName && (
              <span
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 border text-[10px] font-semibold flex-shrink-0 ${
                  isInMultiview
                    ? 'bg-red-500/20 text-red-200 border-red-500/40'
                    : 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                }`}
                title={`IPTV Source: ${pipChannel.sourceName}${isInMultiview ? ' (Active in Multi-View)' : ''}`}
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                </svg>
                <span className="truncate max-w-[80px]">{pipChannel.sourceName}</span>
              </span>
            )}
            <VideoQualityBadge quality={pipVideoQuality} size="sm" />
          </div>
          {autoTesting && (
            <p className="text-xs text-purple-400">
              Testing {currentTestIndex + 1} of {matchingChannels.length}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {autoTesting && (
            <>
              <button
                onClick={handleNextChannel}
                className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-200"
                title="Skip to next channel"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polygon points="5 4 15 12 5 20 5 4" />
                  <line x1="19" y1="5" x2="19" y2="19" />
                </svg>
              </button>
              <button
                onClick={handleStopAutoTest}
                className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-red-400"
                title="Stop auto-testing"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="6" y="6" width="12" height="12" />
                </svg>
              </button>
            </>
          )}
          <button
            onClick={handleAddToMultiview}
            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-purple-400"
            title="Add to Multi-View"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
          <button
            onClick={handleClosePip}
            className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-200"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
      <div className="rounded-lg" style={{ minHeight: '300px' }}>
        <IPTVPlayer
          sessionId={sessionId}
          selectedChannel={pipChannel}
          playbackMethod="mpegts-player"
          matchedChannels={{}}
          theatreMode={false}
          onQualityDetected={setPipVideoQuality}
          skipRecovery={autoTesting}
          onStreamPlaying={handleStreamPlaying}
          onStreamError={handleStreamError}
        />
      </div>
    </div>
  );
};

export default CornerPlayer;
