import React, { useEffect, useRef, useState } from 'react';

/**
 * Movies & TV top bar (2026-11-25): Home, Movies, TV shows, My List and the
 * search box. Sits over the billboard (overlay) or as a solid bar (grid).
 * "/" focuses search from anywhere on the page.
 */
export const SECTIONS = [['all', 'Home'], ['movie', 'Movies'], ['series', 'TV shows'], ['list', 'My List']];

export default function VodNav({ section, onSection, search, onSearch, overlay }) {
  const input = useRef(null);
  // Over the billboard the bar is see-through; once the page scrolls under it, it turns solid.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const el = document.querySelector('main');
    if (!el) return undefined;
    const on = () => setScrolled(el.scrollTop > 40);
    on();
    el.addEventListener('scroll', on, { passive: true });
    return () => el.removeEventListener('scroll', on);
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <nav
      className={`sticky top-0 z-20 flex flex-wrap items-center gap-x-1 gap-y-2 px-4 py-2.5 sm:h-16 sm:flex-nowrap sm:gap-2 sm:px-8 sm:py-0 transition-colors duration-200 ${overlay && !scrolled ? 'bg-[linear-gradient(180deg,rgba(11,12,16,.85),rgba(11,12,16,0))]' : 'border-b border-white/10 bg-[#0b0c10]'}`}
      aria-label="Movies and TV"
    >
      {SECTIONS.map(([k, label]) => (
        <button
          key={k}
          type="button"
          aria-current={section === k ? 'page' : undefined}
          onClick={() => onSection(k)}
          className={`h-9 whitespace-nowrap rounded-md px-2.5 text-[14.5px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${section === k ? 'text-white' : 'text-white/65 hover:text-white'}`}
        >
          {label}
        </button>
      ))}
      <span className="hidden flex-1 sm:block" />
      {/* Phones: search gets its own full-width row under the sections. */}
      <label className="flex h-10 w-full items-center sm:w-[min(320px,46vw)] gap-2.5 rounded-lg border border-white/20 bg-[rgba(11,12,16,.6)] px-3 text-white/60 backdrop-blur focus-within:border-white/50">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4 flex-none" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
        <input
          ref={input}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { onSearch(''); e.currentTarget.blur(); } }}
          placeholder="Search titles"
          aria-label="Search movies and TV shows"
          className="min-w-0 flex-1 bg-transparent text-[16px] text-white sm:text-[14px] placeholder:text-white/45 focus:outline-none"
        />
        {search ? (
          <button type="button" onClick={() => onSearch('')} aria-label="Clear search" className="text-white/60 hover:text-white">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3.5 w-3.5" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        ) : (
          <kbd className="hidden rounded border border-white/20 px-1.5 font-mono text-[10px] text-white/50 sm:inline">/</kbd>
        )}
      </label>
    </nav>
  );
}
