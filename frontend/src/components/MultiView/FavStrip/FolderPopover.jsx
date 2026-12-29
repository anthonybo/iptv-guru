import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import FolderRenameInput from './FolderRenameInput';
import PopoverRow from './PopoverRow';

// ─── FolderPopover ────────────────────────────────────────────────────
//
// A "docked drawer" rather than a floating tooltip. Anchored beneath
// the folder chip via position:fixed (so it can escape the strip's
// horizontal scroll overflow). Sharp notch on top points at the chip.

const FolderPopover = ({
  folder,
  children: members,
  liveSlots,
  playingKey,
  removingId,
  drag,
  railFor: railForFn,
  subtitleFor: subtitleForFn,
  hostOf: hostOfFn,
  onClose,
  onPlayChild,
  onRemoveChild,
  onRenameFolder,
  onDeleteFolder,
  onMoveOutOfFolder,
  onChildDragStart,
  onChildDragEnd
}) => {
  const popoverRef = useRef(null);
  const [renaming, setRenaming] = useState(false);
  const [position, setPosition] = useState(null);

  // Anchor the popover under the folder chip itself. If the chip
  // isn't found (shouldn't happen, but guard anyway), fall back to
  // the rail. position:fixed lets us escape the strip's horizontal
  // overflow container, so we can paint wherever we want.
  useLayoutEffect(() => {
    const calc = () => {
      const chipEl = document.querySelector(`[data-folder-chip-id="${folder.id}"]`);
      const railEl = document.querySelector('[data-favstrip-rail]');
      const anchor = chipEl || railEl || document.body;
      const rect = anchor.getBoundingClientRect();
      const popWidth = 360;
      // Prefer to anchor the popover's LEFT edge under the chip's left
      // edge; clamp to the viewport so it never paints off-screen.
      const desiredLeft = rect.left;
      const clampedLeft = Math.max(
        8,
        Math.min(desiredLeft, window.innerWidth - popWidth - 8)
      );
      setPosition({ top: rect.bottom + 6, left: clampedLeft });
    };
    calc();
    window.addEventListener('resize', calc);
    window.addEventListener('scroll', calc, true);
    return () => {
      window.removeEventListener('resize', calc);
      window.removeEventListener('scroll', calc, true);
    };
  }, [folder.id]);

  // Click outside + Escape closes the popover.
  useEffect(() => {
    const handleDown = (e) => {
      if (!popoverRef.current) return;
      // Don't dismiss if the click landed on the folder chip itself
      // (the chip's chevron toggles the same state and would race).
      if (popoverRef.current.contains(e.target)) return;
      if (e.target.closest('[data-folder-chip-id]')) return;
      onClose?.();
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('mousedown', handleDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  if (!position) return null;

  // Portal to document.body so the popover escapes any ancestor that
  // creates a stacking context (transforms, filters, backdrop-blur on
  // the top bar all do). Without the portal, the tile overlays paint
  // over the popover even with z-[2000].
  const content = (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label={`${folder.name} preset folder`}
      className="fixed z-[2000] w-[360px] rounded-lg bg-zinc-950/95 ring-1 ring-white/25 shadow-[0_18px_42px_-12px_rgba(0,0,0,0.7),0_0_0_1px_rgba(15,23,42,0.6)] backdrop-blur-sm overflow-hidden"
      style={{
        top: position.top,
        left: position.left,
        animation: 'favstrip-popover-in 180ms cubic-bezier(0.4,0,0.2,1)'
      }}
    >
      {/* Header */}
      <div className="flex items-center gap-2 px-3 h-9 border-b border-zinc-800/80 bg-zinc-900/60">
        {/* Folder marker — small bracketed glyph */}
        <span className="text-[9.5px] uppercase tracking-[0.04em] text-zinc-200">
          [GRP]
        </span>
        {/* Name (editable) */}
        {renaming ? (
          <FolderRenameInput
            initial={folder.name}
            onCommit={async (n) => { setRenaming(false); await onRenameFolder?.(n); }}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => setRenaming(true)}
            className="flex-1 min-w-0 truncate text-left text-[12px] font-semibold text-zinc-100 hover:text-zinc-100 transition-colors"
            title="Click to rename"
          >
            {folder.name}
          </button>
        )}
        {/* Count */}
        <span className="text-[10px] tabular-nums tracking-[0.04em] text-zinc-100">
          {String(members.length).padStart(2, '0')}
          <span className="text-zinc-600 ml-1">CH</span>
        </span>
        {/* Delete */}
        <button
          type="button"
          onClick={async () => {
            if (members.length > 0 && !window.confirm(`Delete folder "${folder.name}"? Its ${members.length} preset${members.length === 1 ? '' : 's'} will return to the strip.`)) return;
            await onDeleteFolder?.();
          }}
          className="ml-1 flex-shrink-0 inline-flex items-center justify-center w-5 h-5 rounded text-zinc-500 hover:text-rose-300 hover:bg-rose-500/10 transition"
          title="Delete folder (presets keep, ungroup)"
        >
          <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14z" />
          </svg>
        </button>
        {/* Close */}
        <button
          type="button"
          onClick={onClose}
          className="flex-shrink-0 inline-flex items-center justify-center w-5 h-5 rounded text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition"
          title="Close"
        >
          <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.4} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Body — child list */}
      {members.length === 0 ? (
        <div className="px-3 py-6 text-center text-[10px] uppercase tracking-[0.04em] text-zinc-600">
          No channels in this folder
        </div>
      ) : (
        <ul className="max-h-[360px] overflow-y-auto py-1 [scrollbar-width:thin]">
          {members.map((fav) => {
            const key = `${fav.sourceId}::${fav.channelId}`;
            const slot = liveSlots.get(key);
            const isLive = slot != null;
            const isPlaying = playingKey === key;
            const isRemoving = removingId === fav.id;
            const isDragSource = drag && drag.sourceFavId === fav.id;
            return (
              <PopoverRow
                key={fav.id}
                fav={fav}
                isLive={isLive}
                tileSlot={slot}
                isPlaying={isPlaying}
                isRemoving={isRemoving}
                isDragSource={isDragSource}
                railClass={railForFn(fav.sourceType)}
                subtitle={subtitleForFn(fav)}
                host={hostOfFn(fav.sourceUrl)}
                onPlay={() => onPlayChild?.(fav)}
                onRemove={() => onRemoveChild?.(fav)}
                onMoveOut={() => onMoveOutOfFolder?.(fav.id)}
                onDragStart={(e) => onChildDragStart?.(e, fav)}
                onDragEnd={onChildDragEnd}
              />
            );
          })}
        </ul>
      )}

      {/* Footer hint */}
      <div className="flex items-center justify-between gap-2 px-3 h-7 border-t border-zinc-800/80 bg-zinc-900/40 text-[9px] uppercase tracking-[0.04em] text-zinc-600">
        <span>Drag row → rail to remove from folder</span>
        <span className="tabular-nums text-zinc-700">
          Esc · close
        </span>
      </div>
    </div>
  );
  return typeof document !== 'undefined'
    ? createPortal(content, document.body)
    : content;
};

export default FolderPopover;
