import React, { useRef, useState } from 'react';

export const clock = (s) => {
  const t = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(x).padStart(2, '0')}`;
};

/**
 * The timeline: played (red), loaded (light), and the time under the pointer.
 * Dragging shows where it will land and seeks on release, so a converted stream
 * (which restarts to seek) restarts once, not on every pixel.
 */
export default function Scrubber({ pos, duration, buffered, canSeek, onSeek }) {
  const bar = useRef(null);
  const [hover, setHover] = useState(null); // 0..1 under the pointer
  const [drag, setDrag] = useState(null);
  const known = Number(duration) > 0;
  const at = (e) => {
    const r = bar.current.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  const shown = drag ?? (known ? Math.min(1, pos / duration) : 0);
  const loaded = known ? Math.min(1, Math.max(0, buffered / duration)) : 0;
  const live = known && canSeek;

  return (
    <div
      ref={bar}
      role="slider"
      aria-label="Position"
      aria-valuemin={0}
      aria-valuemax={Math.floor(duration || 0)}
      aria-valuenow={Math.floor(pos || 0)}
      aria-valuetext={known ? `${clock(pos)} of ${clock(duration)}` : clock(pos)}
      className={`group relative flex h-5 items-center ${live ? 'cursor-pointer' : 'cursor-default'}`}
      onPointerMove={(e) => { if (!known) return; const x = at(e); setHover(x); if (drag != null) setDrag(x); }}
      onPointerLeave={() => setHover(null)}
      onPointerDown={(e) => { if (!live) return; e.currentTarget.setPointerCapture(e.pointerId); setDrag(at(e)); }}
      onPointerUp={(e) => { if (drag == null) return; const x = at(e); setDrag(null); onSeek(x * duration); }}
      onPointerCancel={() => setDrag(null)}
    >
      <div className={`absolute inset-x-0 rounded-full bg-white/25 transition-[height] duration-150 ${live ? 'h-1 group-hover:h-[7px]' : 'h-1'}`}>
        <div className="absolute inset-y-0 left-0 rounded-full bg-white/35" style={{ width: `${loaded * 100}%` }} />
        <div className="absolute inset-y-0 left-0 rounded-full bg-[#e50914]" style={{ width: `${shown * 100}%` }} />
      </div>
      {live && (
        <div
          className={`absolute h-4 w-4 -translate-x-1/2 rounded-full bg-[#e50914] shadow-[0_2px_8px_rgba(0,0,0,.5)] transition-transform duration-150 ${drag != null ? 'scale-100' : 'scale-0 group-hover:scale-100'}`}
          style={{ left: `${shown * 100}%` }}
        />
      )}
      {live && (hover != null || drag != null) && (
        <span
          className="pointer-events-none absolute bottom-7 -translate-x-1/2 rounded bg-black/80 px-2 py-0.5 text-[13px] font-semibold tabular-nums text-white shadow-[0_4px_14px_rgba(0,0,0,.5)]"
          style={{ left: `${Math.min(96, Math.max(4, (drag ?? hover) * 100))}%` }}
        >
          {clock((drag ?? hover) * duration)}
        </span>
      )}
    </div>
  );
}
