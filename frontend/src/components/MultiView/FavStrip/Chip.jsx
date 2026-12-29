import React, { useRef } from 'react';

// ─── Chip (top-level preset) ──────────────────────────────────────────

export default React.forwardRef(function Chip({
  fav,
  isLive, tileSlot,
  isPlaying, isRemoving,
  isDragSource, isDragHovered, anyDragging,
  railClass, subtitle, host,
  onPlay, onRemove,
  onDragStart, onDragEnd,
  onDragEnterTarget, onDragLeaveTarget, onDropTarget,
  draggable = true
}, ref) {
  const disabled = isPlaying || isRemoving;
  const enterDepth = useRef(0);

  const tooltip = isLive
    ? `Playing in tile ${tileSlot} · ${subtitle}${host ? ` · ${host}` : ''}`
    : `Play ${fav.name} · ${subtitle}${host ? ` · ${host}` : ''} · drag onto another preset to group`;

  // dragenter/leave bubble — track depth so leaving a child doesn't
  // unhighlight while still inside the chip.
  const handleDragEnter = (e) => {
    if (!anyDragging) return;
    e.preventDefault();
    enterDepth.current += 1;
    if (enterDepth.current === 1) onDragEnterTarget?.(e);
  };
  const handleDragLeave = (e) => {
    if (!anyDragging) return;
    enterDepth.current = Math.max(0, enterDepth.current - 1);
    if (enterDepth.current === 0) onDragLeaveTarget?.(e);
  };
  const handleDragOver = (e) => {
    if (!anyDragging) return;
    e.preventDefault(); // required for drop to fire
    e.dataTransfer.dropEffect = 'move';
  };
  const handleDrop = (e) => {
    if (!anyDragging) return;
    e.preventDefault();
    e.stopPropagation();
    enterDepth.current = 0;
    onDropTarget?.(e);
  };

  return (
    <button
      ref={ref}
      type="button"
      // Guard click in JS rather than via the `disabled` attribute —
      // a disabled <button> doesn't fire drop events in Chrome, which
      // means dragging a folder over a live chip would silently
      // cancel instead of reordering. We still want the chip to be a
      // valid drop target (for folder reorder + chip merge), so the
      // attribute stays off and we no-op the click for live chips.
      onClick={() => { if (!isLive && !disabled) onPlay?.(); }}
      aria-disabled={disabled || isLive || undefined}
      title={tooltip}
      // Drag is allowed even when the chip is currently live in a
      // tile — re-organising into a folder doesn't change playback
      // state. Only block while a mutation is in flight.
      draggable={draggable && !disabled}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className={[
        // Base
        'group/chip relative flex-shrink-0 h-full snap-start inline-flex items-center gap-1.5 px-1.5',
        'overflow-hidden rounded-md text-left',
        'transition-[transform,background-color,box-shadow,opacity] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
        // State styles
        isLive
          ? 'bg-white/[0.08] ring-1 ring-white/30 cursor-default'
          : isPlaying
          ? 'bg-white/[0.10] ring-1 ring-white/40 cursor-wait'
          : isRemoving
          ? 'opacity-40 cursor-not-allowed'
          : 'bg-zinc-900/70 ring-1 ring-zinc-800/80 hover:ring-white/30 hover:bg-zinc-900 hover:-translate-y-px',
        // Drag source: ghosted in place
        isDragSource && 'opacity-30',
        // Drag hovered: amber outline + faint amber wash
        isDragHovered && '!ring-white/70 !bg-white/[0.12] scale-[1.02]',
        // Dim other chips while a drag is in flight to focus attention
        anyDragging && !isDragSource && !isDragHovered && 'opacity-60'
      ].filter(Boolean).join(' ')}
      style={{ maxWidth: '180px', minWidth: '96px' }}
    >
      {/* Source-color rail */}
      <span
        aria-hidden
        className={`relative w-[2px] flex-shrink-0 self-stretch -ml-1.5 bg-gradient-to-b ${
          isLive
            ? 'from-white/20 to-white/20'
            : isPlaying
            ? 'from-white/20 to-white/20'
            : isDragHovered
            ? 'from-white/20 to-white/20'
            : `${railClass} opacity-60 group-hover/chip:opacity-100`
        } transition-opacity duration-150`}
      />

      {/* Logo */}
      <div className="relative flex-shrink-0 w-4 h-4 rounded-sm overflow-hidden bg-zinc-800 ring-1 ring-zinc-700/60">
        {fav.logo ? (
          <img
            src={fav.logo}
            alt=""
            className="w-full h-full object-contain"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            draggable={false}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-zinc-500 text-[7px] uppercase">
            {(fav.name?.[0] || '?').toUpperCase()}
          </div>
        )}
      </div>

      {/* Name */}
      <span className="text-[11px] font-semibold text-zinc-100 truncate min-w-0 flex-shrink leading-none">
        {fav.name}
      </span>

      {/* Drag-hover "merge into folder" hint — appears in place of
          the play icon when a drag is hovering this chip. */}
      {isDragHovered ? (
        <span className="flex-shrink-0 inline-flex items-center gap-0.5 px-1 py-px rounded text-[8.5px] font-bold uppercase tracking-[0.04em] text-zinc-100 leading-none">
          + GRP
        </span>
      ) : isLive ? (
        <span className="flex-shrink-0 inline-flex items-center gap-0.5 px-1 py-px rounded text-[8.5px] font-bold uppercase tracking-[0.04em] text-zinc-100 border border-white/30 bg-white/10 leading-none">
          #{tileSlot}
        </span>
      ) : isPlaying ? (
        <svg className="flex-shrink-0 w-2.5 h-2.5 animate-spin text-zinc-200" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
      ) : (
        <svg
          className="flex-shrink-0 w-3 h-3 text-zinc-200 group-hover/chip:text-zinc-100 transition-colors"
          fill="currentColor" viewBox="0 0 24 24"
          aria-hidden
        >
          <path d="M8 5v14l11-7z" />
        </svg>
      )}

      {/* Remove "x" — only on hover, only when not live & not dragging */}
      {!isLive && !anyDragging && (
        <span
          role="button"
          tabIndex={-1}
          onClick={(e) => { e.stopPropagation(); onRemove?.(); }}
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute top-0 right-0 opacity-0 touch-show group-hover/chip:opacity-100 transition flex items-center justify-center w-3.5 h-3.5 rounded-bl-md bg-zinc-950/90 text-zinc-500 hover:text-rose-300"
          title="Remove from presets"
        >
          <svg className="w-2 h-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </span>
      )}
    </button>
  );
});
