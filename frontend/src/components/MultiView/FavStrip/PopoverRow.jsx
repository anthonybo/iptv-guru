import React from 'react';

// ─── PopoverRow — child chip rendered inside the folder popover ──────

const PopoverRow = ({
  fav,
  isLive, tileSlot,
  isPlaying, isRemoving, isDragSource,
  railClass, subtitle, host,
  onPlay, onRemove, onMoveOut,
  onDragStart, onDragEnd
}) => {
  const disabled = isPlaying || isRemoving;
  return (
    <li>
      <div
        className={[
          'group/row relative flex items-center gap-2 mx-1 px-2 h-8 rounded-md',
          'transition-[background-color,box-shadow,opacity] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
          isLive
            ? 'bg-white/[0.07] ring-1 ring-white/25'
            : isPlaying
            ? 'bg-white/[0.10] ring-1 ring-white/35'
            : 'bg-zinc-900/40 hover:bg-zinc-900/80 ring-1 ring-transparent hover:ring-zinc-800',
          isDragSource && 'opacity-30'
        ].filter(Boolean).join(' ')}
        draggable={!isLive && !disabled}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      >
        {/* Source rail */}
        <span
          aria-hidden
          className={`w-[2px] h-full flex-shrink-0 -ml-2 bg-gradient-to-b ${
            isLive
              ? 'from-white/20 to-white/20'
              : isPlaying
              ? 'from-white/20 to-white/20'
              : `${railClass} opacity-70 group-hover/row:opacity-100`
          } transition-opacity`}
        />
        {/* Logo */}
        <div className="relative flex-shrink-0 w-5 h-5 rounded-sm overflow-hidden bg-zinc-800 ring-1 ring-zinc-700/60">
          {fav.logo ? (
            <img
              src={fav.logo}
              alt=""
              className="w-full h-full object-contain"
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
              draggable={false}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-zinc-500 text-[8px] uppercase">
              {(fav.name?.[0] || '?').toUpperCase()}
            </div>
          )}
        </div>
        {/* Name + subtitle */}
        <button
          type="button"
          onClick={onPlay}
          disabled={disabled || isLive}
          title={isLive ? `Playing in tile ${tileSlot}` : `Play ${fav.name}`}
          className="flex-1 min-w-0 flex flex-col items-start text-left disabled:cursor-default"
        >
          <span className="text-[11.5px] font-semibold text-zinc-100 truncate w-full leading-tight">
            {fav.name}
          </span>
          <span className="text-[8.5px] uppercase tracking-[0.04em] text-zinc-500 truncate w-full leading-tight">
            {subtitle}{host ? ` · ${host}` : ''}
          </span>
        </button>

        {/* Live badge or play affordance */}
        {isLive ? (
          <span className="flex-shrink-0 inline-flex items-center gap-0.5 px-1 py-px rounded text-[8.5px] font-bold uppercase tracking-[0.04em] text-zinc-100 border border-white/30 bg-white/10 leading-none">
            #{tileSlot}
          </span>
        ) : isPlaying ? (
          <svg className="flex-shrink-0 w-3 h-3 animate-spin text-zinc-200" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        ) : (
          <svg
            className="flex-shrink-0 w-3.5 h-3.5 text-zinc-200 group-hover/row:text-zinc-100 transition-colors"
            fill="currentColor" viewBox="0 0 24 24"
            aria-hidden
          >
            <path d="M8 5v14l11-7z" />
          </svg>
        )}

        {/* Action menu on hover — remove-from-folder + delete */}
        {!isLive && (
          <div className="flex-shrink-0 flex items-center gap-0.5 opacity-0 touch-show group-hover/row:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onMoveOut?.(); }}
              className="inline-flex items-center justify-center w-4 h-4 rounded text-zinc-500 hover:text-zinc-100 hover:bg-white/10"
              title="Move out of folder"
            >
              <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth={2.4} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M16 17l5-5-5-5M21 12H9M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" />
              </svg>
            </button>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onRemove?.(); }}
              className="inline-flex items-center justify-center w-4 h-4 rounded text-zinc-500 hover:text-rose-300 hover:bg-rose-500/10"
              title="Remove preset entirely"
            >
              <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth={2.4} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </li>
  );
};

export default PopoverRow;
