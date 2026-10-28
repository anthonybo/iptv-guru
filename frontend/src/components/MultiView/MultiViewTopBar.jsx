import React, { useEffect, useRef, useState } from 'react';
import FavoritesStrip, { computePresetCounts } from './FavoritesStrip';

/**
 * MultiViewTopBar — the slim 40px control panel above the tile grid.
 *
 * Three zones, left to right:
 *   1. PRESETS label + LED counter + favorites strip (collapsible)
 *   2. Auto-fill progress chip (only while running)
 *   3. Search input (when expanded) + ⌘K hint
 *
 * Replaces the old MultiViewHeader entirely. Everything that used to
 * be a labelled button up here has moved to the left rail.
 */
const MultiViewTopBar = ({
  // Favorites
  favorites,
  favoriteFolders = [],
  streams,
  streamOrder,
  onPlayFavorite,
  onRemoveFavorite,
  onCreateFavoriteFolder,
  onRenameFavoriteFolder,
  onDeleteFavoriteFolder,
  onMoveFavoriteToFolder,
  onReorderTopLevelFavorites,
  // Inline search input (toggled by rail's "⌕ Search")
  showSearchInput,
  setShowSearchInput,
  searchQuery,
  setSearchQuery,
  isSearching,
  onSearchChannel,
  // Auto-fill progress (shows pill while filling)
  autoFillProgress,
  // Random/searching stream cancel (visible mid-search)
  searchingStream,
  searchStatus,
  onCancelSearch,
  // Palette
  onOpenPalette,
  // Collapse (useMultiViewChrome): 'open' or the slim 'strip'.
  mode = 'open',
  onToggleCollapse,
  collapsedAll = false,
  onCollapseAll,
  onRestoreAll
}) => {
  const inputRef = useRef(null);

  // Auto-focus the search input when revealed, and bind Esc to close it.
  useEffect(() => {
    if (!showSearchInput) return undefined;
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setShowSearchInput?.(false);
        setSearchQuery?.('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey);
    };
  }, [showSearchInput, setShowSearchInput, setSearchQuery]);

  // Compute top-level vs total counts so the LED reads correctly when
  // folders are in play (one folder = one top-level "tile" even if it
  // holds 6 channels). Falls back to raw length when there are no
  // folders so the value matches the pre-folder behaviour exactly.
  if (mode === 'strip') {
    return (
      <TopStrip
        favorites={favorites}
        onPlayFavorite={onPlayFavorite}
        onOpenPalette={onOpenPalette}
        onExpand={onToggleCollapse}
        collapsedAll={collapsedAll}
        onRestoreAll={onRestoreAll}
        searchingStream={searchingStream}
        searchStatus={searchStatus}
        onCancelSearch={onCancelSearch}
      />
    );
  }

  const presetCounts = computePresetCounts(favorites || [], favoriteFolders || []);
  const favCount = favorites?.length || 0;
  const topLevelCount = presetCounts.topLevelCount;
  const hasFolders = presetCounts.folderCount > 0;

  return (
    <header
      className="relative flex-shrink-0 h-10 flex items-stretch border-b"
      style={{ background: '#0e0f12', borderColor: 'rgba(255,255,255,0.08)' }}
      role="banner"
      aria-label="Multi-view top bar"
    >

      {/* ─── Zone 1: PRESETS label + LED count + strip ──────────────── */}
      <div className="flex items-center gap-2 pl-3 pr-2 flex-1 min-w-0">
        <span className="text-[13px] font-semibold text-zinc-100 flex-shrink-0">
          Presets
        </span>

        {/* LED-style two-digit count. Recessed border + inset shadow +
            amber glow when populated; dark/dim when empty. With
            folders in play, the LED shows top-level tiles and a
            secondary mono badge shows "total channels" so the user
            can tell at a glance how many things are tucked away. */}
        <span
          className={`relative inline-flex items-center px-1.5 py-0.5 rounded-sm text-[10px] tabular-nums tracking-tight border flex-shrink-0 ${
            topLevelCount > 0
              ? 'text-zinc-300 border-white/10 bg-white/[0.04]'
              : 'text-zinc-600 border-white/5 bg-transparent'
          }`}
          aria-label={`${topLevelCount} top-level presets, ${favCount} channels total`}
          title={hasFolders ? `${topLevelCount} tiles · ${favCount} channels` : `${favCount} presets`}
        >
          {String(topLevelCount).padStart(2, '0')}
        </span>
        {hasFolders && (
          <span
            className="hidden sm:inline-flex items-center px-1 py-0.5 rounded-sm text-[9px] tabular-nums tracking-[0.04em] text-zinc-500 border border-zinc-800/60 bg-zinc-950 flex-shrink-0"
            title={`${favCount} channels grouped across ${presetCounts.folderCount} folder${presetCounts.folderCount === 1 ? '' : 's'}`}
          >
            {String(favCount).padStart(2, '0')}<span className="text-zinc-700 ml-0.5">CH</span>
          </span>
        )}

        {/* Slim divider — tiny vertical hairline before the strip. */}
        <span aria-hidden className="h-4 w-px bg-zinc-800 flex-shrink-0 mx-0.5" />

        {/* The strip itself — fills the remaining width and scrolls
            horizontally when it overflows. Single-line chips inside,
            so 28px tall is plenty even after rounding for the icon
            and ring. */}
        <div className="flex-1 min-w-0 h-[26px]" data-favstrip-rail>
          <FavoritesStrip
            favorites={favorites}
            folders={favoriteFolders}
            streams={streams}
            streamOrder={streamOrder}
            onPlay={onPlayFavorite}
            onRemove={onRemoveFavorite}
            onCreateFolder={onCreateFavoriteFolder}
            onRenameFolder={onRenameFavoriteFolder}
            onDeleteFolder={onDeleteFavoriteFolder}
            onMoveFavorite={onMoveFavoriteToFolder}
            onReorderTopLevel={onReorderTopLevelFavorites}
          />
        </div>
      </div>

      {/* ─── Zone 2: AutoFill progress / search status + cancel ────── */}
      {(autoFillProgress || searchingStream) && (
        <div className="flex items-center gap-1.5 px-2 flex-shrink-0 border-l border-zinc-800/80">
          {autoFillProgress && (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-white/30 bg-white/10 text-zinc-100 text-[10px] ">
              <svg className="animate-spin w-3 h-3" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              <span className="truncate max-w-[200px]">{autoFillProgress.status}</span>
            </span>
          )}
          {searchingStream && (
            <>
              {/* Status pill — tells the user WHAT we're searching for so
                  a click on the ticker isn't a silent void. The label is
                  set by useStreamFinder ("Finding stream for Lakers vs
                  Warriors", "Finding a NBA stream", etc.) and clears
                  when the search resolves or aborts. */}
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-white/30 bg-white/10 text-zinc-100 text-[10px]  max-w-[280px]">
                <svg className="animate-spin w-3 h-3 flex-shrink-0" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                <span className="truncate">{searchStatus || 'Searching'}</span>
              </span>
              {onCancelSearch && (
                <button
                  type="button"
                  onClick={onCancelSearch}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 text-[10px]  hover:bg-rose-500/20 transition"
                  title="Cancel search"
                >
                  <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                  Cancel
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* ─── Zone 3: Search input (when shown) + palette hint ───────── */}
      <div className="flex items-center gap-2 px-3 flex-shrink-0 border-l border-zinc-800/80">
        {showSearchInput ? (
          <form onSubmit={onSearchChannel} className="flex items-center gap-1">
            <div className="relative">
              <svg className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-zinc-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                ref={inputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search channels…"
                disabled={isSearching}
                className="w-56 h-6 pl-7 pr-2 text-[11px] rounded-md border border-white/40 bg-zinc-900 text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-white/40 disabled:opacity-50"
              />
            </div>
            <button
              type="submit"
              disabled={isSearching || !searchQuery.trim()}
              className="inline-flex items-center justify-center h-6 px-2 rounded-md border border-white/40 bg-white/10 text-zinc-100 text-[10px]  hover:bg-white/20 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              Find
            </button>
            <button
              type="button"
              onClick={() => { setShowSearchInput(false); setSearchQuery(''); }}
              className="inline-flex items-center justify-center w-6 h-6 rounded-md text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition"
              title="Close search (Esc)"
            >
              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={onOpenPalette}
            className="group/k inline-flex items-center gap-2 h-7 w-[min(320px,28vw)] px-2.5 rounded-md text-zinc-400 bg-white/[0.06] hover:bg-white/[0.1] hover:text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50 transition-colors"
            title="Open command palette"
          >
            <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <span className="flex-1 text-left text-[13px]">Find anything</span>
            <kbd className="text-[10.5px] text-zinc-500">⌘K</kbd>
          </button>
        )}
      </div>

      {/* ─── Zone 4: collapse ─────────────────────────────────────── */}
      <div className="flex items-center gap-0.5 pl-1 pr-2 flex-shrink-0 border-l" style={{ borderColor: 'rgba(255,255,255,0.08)' }}>
        {onToggleCollapse && (
          <ChromeButton onClick={onToggleCollapse} title="Hide this bar">
            <path strokeLinecap="round" strokeLinejoin="round" d="M18 15l-6-6-6 6" />
          </ChromeButton>
        )}
        {onCollapseAll && (
          <ChromeButton onClick={onCollapseAll} title="Collapse everything for more picture (\)">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
          </ChromeButton>
        )}
      </div>
    </header>
  );
};

function ChromeButton({ onClick, title, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="inline-flex items-center justify-center w-7 h-7 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50 transition-colors"
    >
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">{children}</svg>
    </button>
  );
}

// Collapsed top bar: the mark, search first, presets one click away, and
// the way back. 32px, so the wall gets nearly the whole height.
function TopStrip({ favorites = [], onPlayFavorite, onOpenPalette, onExpand, collapsedAll, onRestoreAll, searchingStream, searchStatus, onCancelSearch }) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <header
      className="relative flex-shrink-0 h-8 flex items-center gap-2 px-2 border-b"
      style={{ background: '#0e0f12', borderColor: 'rgba(255,255,255,0.08)' }}
      role="banner"
      aria-label="Multi-view top bar (collapsed)"
    >
      <img src="/favicon.svg" alt="IPTV Guru" className="w-5 h-5 flex-shrink-0" />
      <span className="flex-1" />
      {searchingStream ? (
        <span className="inline-flex items-center gap-2 h-6 px-2.5 rounded-md text-[11.5px] text-zinc-200 bg-white/[0.06] max-w-[420px]">
          <svg className="animate-spin w-3 h-3 flex-shrink-0" fill="none" viewBox="0 0 24 24" aria-hidden="true">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          <span className="truncate">{searchStatus || 'Finding a stream'}</span>
          {onCancelSearch && <button type="button" onClick={onCancelSearch} className="underline underline-offset-2 flex-shrink-0">Cancel</button>}
        </span>
      ) : (
        <button
          type="button"
          onClick={onOpenPalette}
          className="inline-flex items-center gap-2 h-6 w-[min(420px,40vw)] min-w-0 px-2.5 rounded-md text-[12px] whitespace-nowrap text-zinc-400 bg-white/[0.06] hover:bg-white/[0.1] hover:text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50 transition-colors"
          title="Find anything"
        >
          <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <span className="flex-1 min-w-0 truncate text-left">Find anything</span>
          <kbd className="hidden sm:inline text-[10px] text-zinc-500">⌘K</kbd>
        </button>
      )}
      <span className="flex-1" />
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="menu"
          className="inline-flex items-center gap-1 h-6 px-2.5 rounded-md text-[12px] font-medium text-zinc-300 hover:bg-white/[0.08] hover:text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50 transition-colors"
        >
          Presets
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" /></svg>
        </button>
        {open && (
          <div role="menu" className="absolute right-0 top-full mt-1 z-50 w-64 max-h-80 overflow-y-auto rounded-lg py-1" style={{ background: '#1a1c22', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.08), 0 12px 32px -8px rgba(0,0,0,0.8)' }}>
            {favorites.length === 0 && <div className="px-3 py-2 text-[12px] text-zinc-500">No presets yet</div>}
            {favorites.map((f) => (
              <button
                key={f.id || `${f.sourceId}_${f.channelId}`}
                type="button"
                role="menuitem"
                onClick={() => { setOpen(false); onPlayFavorite?.(f); }}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[12.5px] text-zinc-200 hover:bg-white/[0.08] focus:outline-none focus-visible:bg-white/[0.08]"
              >
                {f.logo ? <img src={f.logo} alt="" className="w-4 h-4 rounded-sm object-contain flex-shrink-0" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} /> : <span className="w-4 h-4 flex-shrink-0" />}
                <span className="truncate">{String(f.name || '').trim()}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {collapsedAll && onRestoreAll ? (
        <button
          type="button"
          onClick={onRestoreAll}
          className="inline-flex items-center gap-1 h-6 px-2.5 rounded-md text-[12px] font-medium text-zinc-100 bg-white/[0.08] hover:bg-white/[0.14] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/50 transition-colors"
          title="Restore everything (\)"
        >
          Restore all
        </button>
      ) : (
        <ChromeButton onClick={onExpand} title="Show the full bar">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
        </ChromeButton>
      )}
    </header>
  );
}

export default MultiViewTopBar;

