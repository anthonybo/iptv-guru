import React, { useRef } from 'react';

// ─── DropSeparator — between every pair of top-level items ───────────
//
// Idle: takes up the same 6px the old `gap-1.5` did, fully invisible.
// During an active drag: widens to 12px and reveals an amber slot line
// when hovered, so the user sees exactly where the dropped item will
// land. Drop = caller-provided handler reorders the top-level list.

export const DropSeparator = ({ position, isActive, isHovered, isEdge, onDragEnter, onDragLeave, onDrop }) => {
  const enterDepth = useRef(0);
  const handleEnter = (e) => {
    if (!isActive) return;
    e.preventDefault();
    enterDepth.current += 1;
    if (enterDepth.current === 1) onDragEnter?.();
  };
  const handleLeave = () => {
    if (!isActive) return;
    enterDepth.current = Math.max(0, enterDepth.current - 1);
    if (enterDepth.current === 0) onDragLeave?.();
  };
  const handleOver = (e) => {
    if (!isActive) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };
  const handleDrop = (e) => {
    if (!isActive) return;
    e.preventDefault();
    e.stopPropagation();
    enterDepth.current = 0;
    onDrop?.();
  };

  // Width strategy:
  //   idle           → 6px (matches the original gap-1.5)
  //   active (drag)  → 20px for inner separators, 28px for edges so the
  //                    leftmost and rightmost slots are easy to hit
  //                    without precise aim
  //   isHovered      → +amber line on top of the active width
  const widthClass = !isActive ? 'w-1.5' : isEdge ? 'w-7' : 'w-5';

  return (
    <div
      data-drop-separator-position={position}
      onDragEnter={handleEnter}
      onDragLeave={handleLeave}
      onDragOver={handleOver}
      onDrop={handleDrop}
      className={[
        'relative flex-shrink-0 h-full self-stretch',
        'transition-[width] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
        widthClass
      ].join(' ')}
      aria-hidden={!isActive}
    >
      {/* Drop indicator — vertical amber line, only visible while hovered. */}
      <span
        aria-hidden
        className={[
          'absolute top-1 bottom-1 left-1/2 -translate-x-1/2 rounded',
          'transition-[background-color,box-shadow,width] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)]',
          isHovered
            ? 'w-[2px] bg-zinc-200'
            : isActive
            ? 'w-px bg-zinc-700/60'
            : 'w-px bg-transparent'
        ].join(' ')}
      />
    </div>
  );
};

// ─── Sub-components ───────────────────────────────────────────────────

export const ScrollEdge = ({ dir, onClick, anyDragging }) => (
  <button
    type="button"
    onClick={onClick}
    // During a drag, become invisible to pointer events so the user
    // can reach the leftmost/rightmost DropSeparator underneath
    // without us absorbing the drop. The button still occupies space
    // visually — we just stop intercepting.
    className={`absolute top-1/2 -translate-y-1/2 z-10 flex h-6 w-5 items-center justify-center bg-zinc-950/90 text-zinc-400 ring-1 ring-zinc-800 hover:text-zinc-100 hover:ring-white/30 transition ${
      dir < 0 ? 'left-0 rounded-r-md' : 'right-0 rounded-l-md'
    } ${anyDragging ? 'pointer-events-none opacity-30' : ''}`}
    aria-label={dir < 0 ? 'Scroll presets left' : 'Scroll presets right'}
  >
    <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5}
        d={dir < 0 ? 'M15 19l-7-7 7-7' : 'M9 5l7 7-7 7'}
      />
    </svg>
  </button>
);

export const EmptyHint = () => (
  <div className="flex items-center gap-2 text-[12px] text-zinc-500 px-2 whitespace-nowrap truncate">
    <svg className="w-3 h-3 text-zinc-400 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 21s-7.5-4.7-9.6-9.4C1.1 8.4 3.4 5 7 5c2 0 3.8 1.1 5 2.7C13.2 6.1 15 5 17 5c3.6 0 5.9 3.4 4.6 6.6C19.5 16.3 12 21 12 21z" />
    </svg>
    <span className="truncate">No presets yet. Tap ♥ on any channel to save it here; drag presets together to group them.</span>
  </div>
);
