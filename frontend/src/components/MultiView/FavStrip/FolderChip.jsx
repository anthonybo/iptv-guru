import React, { useMemo, useRef } from 'react';
import { railFor } from './favStripHelpers';
import FolderRenameInput from './FolderRenameInput';

// ─── FolderChip ───────────────────────────────────────────────────────
//
// Aesthetic: literal stacked cards. Two offset shadow layers behind the
// chip, no rounded blob, no fancy logo grid — the back layers ARE the
// "this is a stack" cue. Count badge is mono in brackets like `[ 04 ]`.

const FolderChip = ({
  folder,
  children: members,
  isOpen,
  isRenamePending,
  isFlashing,
  isDragHovered,
  isDragSource,
  anyDragging,
  onToggleOpen,
  onCommitRename,
  onCancelRename,
  onRequestRename,
  onPlayFirstChild,
  onDragStart,
  onDragEnd,
  onDragEnterTarget,
  onDragLeaveTarget,
  onDropTarget
}) => {
  const enterDepth = useRef(0);

  // Determine rail color: single-source folders inherit, mixed = amber.
  const sourceTypes = useMemo(
    () => new Set(members.map((m) => m.sourceType)),
    [members]
  );
  const uniformSourceType = sourceTypes.size === 1 ? [...sourceTypes][0] : null;
  const railClass = uniformSourceType
    ? railFor(uniformSourceType)
    : 'from-white/20 to-white/20';

  // Primary logo: first child's. Folder badge is the count.
  const primaryLogo = members[0]?.logo;
  const primaryFallback = (members[0]?.name?.[0] || folder.name?.[0] || '·').toUpperCase();
  const count = members.length;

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
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };
  const handleDrop = (e) => {
    if (!anyDragging) return;
    e.preventDefault();
    e.stopPropagation();
    enterDepth.current = 0;
    onDropTarget?.(e);
  };

  const tooltip = `${folder.name} — ${count} channel${count === 1 ? '' : 's'} · click to play first · ⌄ to expand`;

  return (
    <div
      data-folder-chip-id={folder.id}
      // The wrapper is the drag source. Dragging from anywhere inside
      // (body button or chevron) initiates folder reorder. Plain
      // clicks still work because HTML5 DnD only kicks in after ~3px
      // of movement, below which the click event still fires.
      draggable={!isRenamePending && !anyDragging || isDragSource}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={[
        'group/folder relative flex-shrink-0 h-full snap-start',
        'transition-opacity duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
        isDragSource && 'opacity-30'
      ].filter(Boolean).join(' ')}
      style={{ minWidth: '128px', maxWidth: '200px' }}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Stacked-card shadows — two layers peeking behind the chip.
          These are the visual signal "this is a stack". */}
      <span
        aria-hidden
        className="absolute inset-0 rounded-md bg-zinc-900/40 ring-1 ring-zinc-800/70 pointer-events-none"
        style={{ transform: 'translate(3px, 1px)', zIndex: 0 }}
      />
      <span
        aria-hidden
        className="absolute inset-0 rounded-md bg-zinc-900/55 ring-1 ring-zinc-800/80 pointer-events-none"
        style={{ transform: 'translate(1.5px, 0.5px)', zIndex: 0 }}
      />

      {/* Front chip — flex with play surface (left) + chevron (right) */}
      <div
        className={[
          'relative h-full flex items-stretch rounded-md overflow-hidden',
          'transition-[transform,background-color,box-shadow,opacity] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
          isDragHovered
            ? 'bg-white/[0.10] ring-1 ring-white/70 scale-[1.02]'
            : isOpen
            ? 'bg-zinc-900 ring-1 ring-white/40 -translate-y-px'
            : 'bg-zinc-900/85 ring-1 ring-zinc-800/80 hover:ring-white/30 hover:bg-zinc-900 hover:-translate-y-px',
          anyDragging && !isDragHovered && 'opacity-60'
        ].filter(Boolean).join(' ')}
        style={{
          zIndex: 1,
          animation: isFlashing
            ? 'favstrip-merge-flash 350ms cubic-bezier(0.4,0,0.2,1)'
            : isDragHovered
            ? 'favstrip-folder-glow 1s cubic-bezier(0.4,0,0.2,1) infinite'
            : undefined
        }}
      >
        {/* Source-color rail */}
        <span
          aria-hidden
          className={`relative w-[2px] flex-shrink-0 self-stretch bg-gradient-to-b ${
            isOpen || isDragHovered
              ? 'from-white/20 to-white/20'
              : `${railClass} opacity-70 group-hover/folder:opacity-100`
          } transition-opacity duration-150`}
        />

        {/* Body — play target */}
        <button
          type="button"
          onClick={onPlayFirstChild}
          title={tooltip}
          className="flex-1 min-w-0 inline-flex items-center gap-1.5 px-1.5 text-left"
        >
          {/* Logo (with a tiny corner notch indicating stack) */}
          <div className="relative flex-shrink-0 w-4 h-4 rounded-sm overflow-hidden bg-zinc-800 ring-1 ring-zinc-700/60">
            {primaryLogo ? (
              <img
                src={primaryLogo}
                alt=""
                className="w-full h-full object-contain"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                draggable={false}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-zinc-500 text-[7px] uppercase">
                {primaryFallback}
              </div>
            )}
            {/* Stack-corner notch — tiny amber slash on top-right */}
            <span
              aria-hidden
              className="absolute top-0 right-0 w-[5px] h-[5px] bg-white/80"
              style={{ clipPath: 'polygon(100% 0, 100% 100%, 0 0)' }}
            />
          </div>

          {/* Name (or inline rename input) */}
          {isRenamePending ? (
            <FolderRenameInput
              initial={folder.name}
              onCommit={onCommitRename}
              onCancel={onCancelRename}
            />
          ) : (
            <span
              className="text-[11px] font-semibold text-zinc-100 truncate min-w-0 flex-shrink leading-none"
              onDoubleClick={(e) => { e.stopPropagation(); onRequestRename?.(); }}
            >
              {folder.name}
            </span>
          )}

          {/* Drag-hover hint — replaces the count when something can be merged */}
          {isDragHovered ? (
            <span className="flex-shrink-0 inline-flex items-center px-1 py-px rounded text-[8.5px] font-bold uppercase tracking-[0.04em] text-zinc-100 leading-none">
              + ADD
            </span>
          ) : (
            <span
              className="flex-shrink-0 text-[9.5px] tabular-nums tracking-[0.08em] text-zinc-100 leading-none"
              title={`${count} channel${count === 1 ? '' : 's'} in this preset`}
            >
              [&nbsp;{String(count).padStart(2, '0')}&nbsp;]
            </span>
          )}
        </button>

        {/* Chevron — separate click target, opens popover */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onToggleOpen?.(); }}
          title={isOpen ? 'Close folder' : 'Expand folder'}
          className={[
            'flex-shrink-0 inline-flex items-center justify-center w-5 h-full border-l',
            'transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
            isOpen
              ? 'border-white/30 text-zinc-100 bg-white/[0.08]'
              : 'border-zinc-800/80 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/60'
          ].join(' ')}
        >
          <svg
            className={`w-3 h-3 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
            viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4}
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      </div>
    </div>
  );
};

export default FolderChip;
