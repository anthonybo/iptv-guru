import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import IPTVPlayer from '../../IPTVPlayer';

/**
 * PickerPreview — a small picture-in-picture box for the channel picker.
 *
 * A pass/fail verdict proves a stream responds; it says nothing about what is
 * on it. Searching "reelz" returns ~200 entries across accounts and several of
 * them are a working stream of the wrong station — a regional feed, a 24/7
 * marathon channel, an event placeholder. The only thing that settles it is
 * seeing the picture, so testing a row now shows it.
 *
 * Muted by default: this opens while the user is scanning a list, and a list
 * that starts making noise on every test is worse than no preview at all.
 * Sound is one click away for when the picture alone is ambiguous.
 */
const PickerPreview = ({ channel, sessionId, verdict, onClose, onAdd, adding, onFailed }) => {
  const [muted, setMuted] = useState(true);
  // The player leaves finding another feed to its page. `onFailed` may show another one and answer
  // true; otherwise the point is this one feed, so say it failed.
  const [dead, setDead] = useState(false);
  const [tries, setTries] = useState(0);
  const which = channel && `${channel.sourceId}-${channel.id}`;
  useEffect(() => { setDead(false); }, [which]);

  if (!channel) return null;

  const account = channel.sourceUsername || channel.sourceMac || null;

  // Portalled to <body>. The drawer this is launched from is animated with a
  // transform, and a transformed ancestor becomes the containing block for
  // position:fixed — which pinned the box inside the drawer instead of the
  // viewport, and left the <video> rendering inside a composited layer where
  // it never painted despite the proxy delivering 25MB. Escaping to the body
  // fixes both.
  return createPortal(
    <div
      className="fixed bottom-4 right-4 z-[9999] w-[340px] overflow-hidden rounded-xl border border-slate-700/70 bg-slate-950 shadow-[0_18px_50px_-12px_rgba(0,0,0,0.85)]"
      role="dialog"
      aria-label={`Preview of ${channel.name}`}
    >
      {/* Identity first — the whole point is confirming WHICH station this is,
          so the name and the account it came from lead. */}
      <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-900/70 px-2.5 py-2">
        {channel.logo && (
          <img
            src={channel.logo}
            alt=""
            className="h-6 w-6 flex-shrink-0 rounded object-contain bg-slate-800"
            onError={(e) => { e.target.style.display = 'none'; }}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] font-medium text-slate-100">{channel.name}</div>
          {account && (
            <div className="truncate font-mono text-[10px] text-cyan-300/80">@{account}</div>
          )}
        </div>

        {verdict && (
          <span
            title={verdict.status === 'passed'
              ? `Working${verdict.codec ? ` · ${verdict.codec}` : ''}`
              : (verdict.error || 'Failed')}
            className={`flex-shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ring-1 ${
              verdict.status === 'passed'
                ? 'text-emerald-300 bg-emerald-500/[0.10] ring-emerald-500/30'
                : 'text-rose-300 bg-rose-500/[0.10] ring-rose-500/30'
            }`}
          >
            {verdict.status === 'passed' ? (verdict.resolution || 'OK') : 'DEAD'}
          </span>
        )}

        <button
          type="button"
          onClick={onClose}
          aria-label="Close preview"
          className="flex-shrink-0 rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
            <path d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="relative aspect-video w-full bg-black">
        {dead ? (
          <div role="alert" className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-[13px] text-slate-200">
            This feed didn't play.
            <button type="button" onClick={() => { setDead(false); setTries((n) => n + 1); }} className="rounded-md border border-slate-600 px-3 py-1.5 text-[12px] font-semibold transition hover:border-slate-400">Try again</button>
          </div>
        ) : <IPTVPlayer
          key={`${which}-${tries}`}
          onStreamDead={() => { if (!onFailed?.()) setDead(true); }}
          sessionId={sessionId}
          selectedChannel={channel}
          playbackMethod="mpegts-player"
          matchedChannels={{}}
          theatreMode
          muted={muted}
          volume={1}
        />}
      </div>

      <div className="flex items-center gap-2 border-t border-slate-800 bg-slate-900/70 px-2.5 py-2">
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
        >
          {muted ? (
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 5L6 9H2v6h4l5 4V5z" /><path d="M23 9l-6 6M17 9l6 6" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 5L6 9H2v6h4l5 4V5z" /><path d="M19.07 4.93a10 10 0 010 14.14M15.54 8.46a5 5 0 010 7.07" />
            </svg>
          )}
          {muted ? 'Unmute' : 'Mute'}
        </button>

        <div className="flex-1" />

        {onAdd && (
          <button
            type="button"
            onClick={onAdd}
            disabled={adding}
            className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/[0.10] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-cyan-200 transition hover:bg-cyan-500/20 disabled:cursor-wait disabled:opacity-60"
          >
            {adding ? 'Adding' : 'Add this one'}
            <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        )}
      </div>
    </div>,
    document.body
  );
};

export default PickerPreview;
