import React, { useEffect } from 'react';
import EPGMatcher from '../../EPGMatcher';

/**
 * "Fix guide data": the EPG matcher for one channel, in a drawer over the
 * IPTV Editor. Opened from the Watch page ("Guide data wrong?") or from a
 * channel's detail drawer. The guide links most channels on its own; this is
 * for the ones it got wrong or missed, and the matches saved here are what the
 * published playlist's guide uses.
 */
const GuideFixDrawer = ({ channel, sessionId, matchedChannels, onEpgMatch, onClose }) => {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!channel) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-label={`Fix guide data for ${channel.name}`}>
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative flex h-full w-full max-w-2xl flex-col overflow-hidden border-l border-slate-800 bg-slate-950 shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-slate-800 p-6">
          <div className="flex min-w-0 items-center gap-4">
            {channel.logo && (
              <div className="h-12 w-12 flex-shrink-0 overflow-hidden rounded-lg bg-slate-800">
                <img src={channel.logo} alt="" className="h-full w-full object-contain" />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="truncate text-xl font-bold text-slate-100">Fix guide data: {channel.name}</h2>
              <p className="mt-1 text-sm text-slate-400">
                Pick the guide channel this stream really is. The match is saved for this channel and used in your published guide.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} title="Close (Esc)"
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200">
            <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-6">
          <EPGMatcher
            sessionId={sessionId}
            selectedChannel={channel}
            onEpgMatch={onEpgMatch}
            matchedChannels={matchedChannels}
          />
        </div>
      </div>
    </div>
  );
};

export default GuideFixDrawer;
