import React, { useEffect, useRef, useState } from 'react';

const FolderRenameInput = ({ initial, onCommit, onCancel }) => {
  const inputRef = useRef(null);
  const [value, setValue] = useState(initial || '');

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    // Defer focus so the input is fully mounted before we yank focus
    // away from the chip's button (which fired the rename request).
    const t = requestAnimationFrame(() => {
      el.focus();
      el.select();
    });
    return () => cancelAnimationFrame(t);
  }, []);

  const commit = () => {
    const trimmed = value.trim().slice(0, 60);
    if (trimmed) onCommit?.(trimmed);
    else onCancel?.();
  };

  return (
    <input
      ref={inputRef}
      type="text"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        if (e.key === 'Escape') { e.preventDefault(); onCancel?.(); }
      }}
      onBlur={commit}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      maxLength={60}
      className="min-w-0 flex-1 bg-zinc-950/60 ring-1 ring-white/50 rounded-sm px-1 text-[11px] font-semibold text-zinc-100 leading-none caret-amber-300 focus:outline-none focus:ring-white/20 placeholder:text-zinc-600"
      style={{ fontFamily: 'inherit' }}
    />
  );
};

export default FolderRenameInput;
