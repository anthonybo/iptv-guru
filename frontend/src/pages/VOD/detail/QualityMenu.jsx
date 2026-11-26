import React, { useEffect, useRef, useState } from 'react';

/**
 * QualityMenu — small dropdown for the Now-Playing bar. Lives outside
 * the player so the controls don't block the picture.
 *
 * "Source (native)" returns to the picker's natural choice (direct or
 * `-c copy` transmux). Any other choice forces a server-side ffmpeg
 * re-encode at that height. Heights above the source are hidden — no
 * point upscaling, just costs CPU.
 */
const QualityMenu = ({ sourceHeight, qualityHeight, onChange }) => {
  const [open, setOpen] = useState(false);
  // Click-outside handler — gives the menu the usual dismiss-on-blur
  // behavior without pulling in a popover library.
  const rootRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const handler = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 h-6 px-2 rounded-md border border-slate-700/60 bg-slate-900/60 hover:border-slate-600 hover:bg-slate-800 font-mono text-[10px] uppercase tracking-[0.18em] text-slate-300 hover:text-cyan-200 transition"
        title="Pick output quality — non-Source options force a server re-encode"
      >
        Quality
        <svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.4}>
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open && (
        <div className="absolute top-full right-0 mt-1 min-w-[160px] rounded-md bg-slate-950/95 ring-1 ring-slate-700/80 shadow-xl overflow-hidden z-10">
          {[null, 1080, 720, 480].map((h) => {
            if (h && sourceHeight && h > sourceHeight) return null;
            const isActive = (qualityHeight || null) === h;
            const label = h === null ? 'Source (native)' : `${h}p (re-encode)`;
            return (
              <button
                key={String(h)}
                type="button"
                onClick={() => { setOpen(false); onChange(h); }}
                className={`w-full text-left px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] transition ${
                  isActive
                    ? 'bg-cyan-500/20 text-cyan-100'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default QualityMenu;
