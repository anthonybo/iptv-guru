import React from 'react';
import IPTVPlayer from '../../IPTVPlayer';
import VideoQualityBadge from '../VideoQualityBadge';
import { addToMultiview } from '../../utils/multiviewManager';
import { showToast } from '../Toast';

// Auto-Find's small player: the channel being tried, its progress, Skip and Stop.
const AutoTestPiPPlayer = React.memo(({ channel, sessionId, currentIndex, totalChannels, onSkip, onStop, isActive, foundWorking = false }) => {
  const [isMinimized, setIsMinimized] = React.useState(false);
  const [videoQuality, setVideoQuality] = React.useState(null);
  const [debouncedChannel, setDebouncedChannel] = React.useState(null);
  const debounceTimerRef = React.useRef(null);

  // Debounce channel changes to prevent rapid stream switching
  React.useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    // Small delay to let React StrictMode double-mount settle
    debounceTimerRef.current = setTimeout(() => {
      setDebouncedChannel(channel);
    }, 100);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [channel?.id, channel?.sourceId]);

  // Reset quality when channel changes
  React.useEffect(() => {
    setVideoQuality(null);
  }, [debouncedChannel?.id]);

  const handleAddToMultiview = async () => {
    const success = await addToMultiview(channel);

    if (success) {
      window.dispatchEvent(new Event('multiviewUpdate'));
      showToast(`Added "${channel.name}" to Multi-View`, 'success');
    } else {
      showToast('Failed to add to Multi-View', 'error');
    }
  };

  if (!channel || !debouncedChannel) return null;

  return (
    <div
      className={`fixed z-[9999] transition-all duration-300 ${
        isMinimized
          ? 'bottom-4 right-4 w-16 h-16'
          : 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 w-[calc(100%-2rem)] aspect-video sm:w-[480px] sm:h-[320px] sm:aspect-auto md:bottom-4'
      }`}
      style={{
        boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)'
      }}
    >
      <div className="relative w-full h-full rounded-xl overflow-hidden border border-cyan-500/40 bg-slate-950 flex flex-col shadow-[0_0_28px_-6px_rgba(34,211,238,0.35)]">
        {/* Header */}
        {!isMinimized && (
          <div className="flex-shrink-0 z-50 bg-slate-950/95 px-3 py-2 border-b border-slate-800/70 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {channel.logo && (
                  <img
                    src={channel.logo}
                    alt={channel.name}
                    className="w-6 h-6 object-contain flex-shrink-0 rounded"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <div className="text-xs font-medium text-slate-200 truncate">
                      {channel.name}
                    </div>
                    <VideoQualityBadge quality={videoQuality} size="sm" />
                  </div>
                  <div className={`font-mono text-[10px] uppercase tracking-[0.16em] tabular-nums inline-flex items-center gap-1.5 ${isActive ? 'text-cyan-300' : foundWorking ? 'text-emerald-300' : 'text-slate-500'}`}>
                    {isActive && <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />}
                    {foundWorking && !isActive && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                    {isActive ? `Testing ${currentIndex + 1} / ${totalChannels}` : foundWorking ? 'On air' : 'Reached end'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {/* Add to Multiview button */}
                <button
                  onClick={handleAddToMultiview}
                  className="p-1 rounded hover:bg-cyan-500/15 text-slate-400 hover:text-cyan-300 transition-colors"
                  title="Add to Multi-View"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                  </svg>
                </button>
                {/* Skip/Next button - always visible */}
                <button
                  onClick={onSkip}
                  className={`px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-[0.14em] transition-colors ${
                    isActive
                      ? 'bg-slate-800/80 hover:bg-slate-700 text-slate-200'
                      : 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-500/40'
                  }`}
                  title={isActive ? "Skip to next channel" : "Continue testing next channel"}
                >
                  {isActive ? 'Skip' : 'Next'}
                </button>
                {/* Stop/Close button */}
                <button
                  onClick={onStop}
                  className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-[0.14em] bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition-colors"
                  title={isActive ? "Stop auto-testing" : "Close player"}
                >
                  {isActive ? 'Stop' : 'Close'}
                </button>
                {/* Minimize button */}
                <button
                  onClick={() => setIsMinimized(!isMinimized)}
                  className="p-1 rounded hover:bg-slate-800/60 text-slate-400 hover:text-slate-200 transition-colors"
                  title="Minimize"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Minimized view */}
        {isMinimized && (
          <button
            onClick={() => setIsMinimized(false)}
            className="w-full h-full flex flex-col items-center justify-center bg-cyan-500/[0.08] hover:bg-cyan-500/15 transition-colors border border-cyan-500/40 rounded-xl"
            title="Expand auto-test player"
          >
            {channel.logo ? (
              <img
                src={channel.logo}
                alt={channel.name}
                className="w-8 h-8 object-contain mb-1"
              />
            ) : (
              <svg className="w-6 h-6 text-cyan-300 mb-1 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            )}
            <span className="font-mono text-[10px] tabular-nums text-cyan-300">{currentIndex + 1}/{totalChannels}</span>
          </button>
        )}

        {/* Video player */}
        {!isMinimized && (
          <div className="flex-1 bg-black overflow-hidden relative pip-player-container">
            <style>{`
              .pip-player-container video {
                width: 100% !important;
                height: 100% !important;
                object-fit: contain !important;
              }
              .pip-player-container > div {
                width: 100% !important;
                height: 100% !important;
              }
            `}</style>
            <div className="absolute inset-0">
              <IPTVPlayer
                key={`autotest-${debouncedChannel.sourceId}-${debouncedChannel.id}`}
                sessionId={sessionId}
                selectedChannel={debouncedChannel}
                playbackMethod="mpegts-player"
                matchedChannels={{}}
                theatreMode={true}
                onQualityDetected={setVideoQuality}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
});


export default AutoTestPiPPlayer;
