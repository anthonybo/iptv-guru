import React, { useState } from 'react';

/* ────────── CHANNEL ROW (shared) ────────── */

const ChannelRow = ({
  channel,
  liveOverride = null,    // boolean | null. null = unknown.
  onPick,
  onSaveAndAdd,
  onSaveOnly,
  onRemoveFavorite,
  onRenameFavorite,
  isFavorited = false,
  isPicking = false,
  showDescription = false,
  isSavedRow = false
}) => {
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState(channel.name || '');

  const isLive = liveOverride === null ? channel.isLive : liveOverride;
  const liveKnown = liveOverride !== null || typeof channel.isLive === 'boolean';

  return (
    <li>
      <div
        className={`group/yt relative flex items-stretch gap-3 rounded-xl overflow-hidden transition ${
          isPicking
            ? 'bg-rose-500/[0.08] ring-1 ring-rose-500/40 cursor-wait'
            : 'bg-slate-900/40 hover:bg-slate-800/70 ring-1 ring-transparent hover:ring-slate-700/70'
        }`}
      >
        {/* Left rail — YouTube red */}
        <span
          className={`relative w-[3px] flex-shrink-0 self-stretch bg-gradient-to-b ${
            isLive
              ? 'from-rose-300 to-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]'
              : 'from-slate-500 to-slate-700 opacity-60'
          } transition`}
        >
          {isLive && (
            <span className="absolute -top-0.5 -left-0.5 -right-0.5 h-1.5 rounded-full bg-rose-300 animate-pulse" />
          )}
        </span>

        {/* Body */}
        <div className="flex-1 min-w-0 flex items-center gap-3 pr-3 py-2.5">
          {/* Avatar */}
          <div className="relative flex-shrink-0 w-9 h-9 rounded-full overflow-hidden bg-slate-800 ring-1 ring-slate-700/60">
            {channel.avatarUrl ? (
              <img
                src={channel.avatarUrl}
                alt=""
                className="w-full h-full object-cover"
                onError={(e) => { e.target.style.display = 'none'; }}
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-slate-600 text-xs font-bold">
                {String(channel.name || '?').slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>

          {/* Name + handle + status pills */}
          <div className="flex-1 min-w-0">
            {renaming ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onRenameFavorite?.(draftName.trim() || null);
                  setRenaming(false);
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onBlur={() => { setRenaming(false); setDraftName(channel.name || ''); }}
                  autoFocus
                  className="flex-1 min-w-0 px-2 py-0.5 rounded bg-slate-800 ring-1 ring-rose-500/40 text-sm text-slate-100 outline-none"
                />
              </form>
            ) : (
              <div className="text-sm font-semibold text-slate-100 truncate">
                {channel.name}
              </div>
            )}
            <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-500 font-mono">
              {channel.handle && <span className="truncate max-w-[140px]">{channel.handle}</span>}
              {channel.handle && liveKnown && <span className="text-slate-700">·</span>}
              {liveKnown && (
                <span className={`inline-flex items-center gap-1 px-1.5 py-px rounded-sm text-[9px] font-bold uppercase tracking-[0.16em] ${
                  isLive
                    ? 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/40'
                    : 'bg-slate-800/60 text-slate-500 ring-1 ring-slate-700/40'
                }`}>
                  {isLive ? <><span className="w-1 h-1 rounded-full bg-rose-400 animate-pulse" /> LIVE</> : 'OFFLINE'}
                </span>
              )}
            </div>
            {showDescription && channel.description && (
              <div className="mt-1.5 text-[11px] text-slate-500 line-clamp-2 leading-tight">
                {channel.description.slice(0, 160)}
              </div>
            )}
          </div>

          {/* Right-side actions */}
          <div className="flex-shrink-0 flex items-center gap-1.5">
            {!isSavedRow && (onSaveOnly || onSaveAndAdd) && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); (onSaveOnly || onSaveAndAdd)(channel); }}
                disabled={isPicking || isFavorited}
                className={`p-1.5 rounded-md transition ${
                  isFavorited
                    ? 'text-amber-300/90 cursor-default'
                    : 'text-slate-500 hover:text-amber-300 hover:bg-amber-500/10'
                }`}
                title={isFavorited ? 'Saved to favorites' : 'Save to favorites'}
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4" fill={isFavorited ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.5}>
                  <path d="M12 21s-7.5-4.7-9.6-9.4C1.1 8.4 3.4 5 7 5c2 0 3.8 1.1 5 2.7C13.2 6.1 15 5 17 5c3.6 0 5.9 3.4 4.6 6.6C19.5 16.3 12 21 12 21z" />
                </svg>
              </button>
            )}
            {isSavedRow && onRenameFavorite && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setRenaming(true); setDraftName(channel.name || ''); }}
                className="p-1.5 rounded-md text-slate-500 hover:text-cyan-300 hover:bg-cyan-500/10 transition"
                title="Rename"
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 0 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125" />
                </svg>
              </button>
            )}
            {isSavedRow && onRemoveFavorite && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onRemoveFavorite(); }}
                className="p-1.5 rounded-md text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 transition"
                title="Remove favorite"
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
                </svg>
              </button>
            )}
            <button
              type="button"
              onClick={() => onPick?.(channel)}
              disabled={isPicking}
              className={`px-3 py-1.5 rounded-md text-[11px] font-semibold uppercase tracking-[0.14em] transition ${
                isPicking
                  ? 'bg-rose-500/15 text-rose-200 cursor-wait'
                  : isLive === false && liveKnown
                  ? 'bg-slate-800/60 text-slate-500 hover:bg-slate-800 hover:text-slate-300 ring-1 ring-slate-700'
                  : 'bg-rose-500/20 hover:bg-rose-500/35 ring-1 ring-rose-500/40 text-rose-100'
              }`}
              title={isLive === false && liveKnown ? 'Add tile — channel is offline, will show OFFLINE state' : 'Add to multi-view'}
            >
              {isPicking ? '…' : 'Add'}
            </button>
          </div>
        </div>
      </div>
    </li>
  );
};

export default ChannelRow;
