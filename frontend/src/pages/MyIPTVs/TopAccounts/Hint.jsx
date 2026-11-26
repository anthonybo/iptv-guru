import React, { useId } from 'react';

/**
 * Hover (or keyboard focus) tooltip for anything in the Top accounts drawer.
 * The child is the trigger; `text` shows in a small panel under it.
 * `align` keeps the panel inside the drawer: 'start' for things near the left
 * edge, 'end' near the right, 'center' otherwise.
 */
export default function Hint({ text, align = 'center', children, className = '' }) {
  const id = useId();
  const place = align === 'start' ? 'left-0' : align === 'end' ? 'right-0' : 'left-1/2 -translate-x-1/2';
  return (
    <span className={`group/hint relative ${className}`}>
      <span tabIndex={0} aria-describedby={id} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60">
        {children}
      </span>
      <span
        id={id}
        role="tooltip"
        className={`pointer-events-none invisible absolute top-full z-20 mt-1.5 w-64 whitespace-normal rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-sans text-xs font-normal normal-case leading-relaxed tracking-normal text-slate-300 opacity-0 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.7)] transition-opacity duration-150 group-hover/hint:visible group-hover/hint:opacity-100 group-focus-within/hint:visible group-focus-within/hint:opacity-100 ${place}`}
      >
        {text}
      </span>
    </span>
  );
}
