import React, { useEffect, useMemo, useRef, useState } from 'react';
import PickerPreview from './PickerPreview';
import PickerRow from './ChannelPicker/PickerRow';
import PickerSearchBar from './ChannelPicker/PickerSearchBar';
import { LoadingState, ErrorState, EmptyState } from './ChannelPicker/PickerStates';
import { favoriteToChannel } from './ChannelPicker/pickerHelpers';
import usePickerTests from './ChannelPicker/usePickerTests';

/**
 * Modal that shows two complementary lists for picking a channel:
 *
 *   1. **Results** — candidates from a free-form query or per-tile alt-
 *      source lookup. Same disambiguation flow as before; rows list
 *      every (channel, source, account) combination so the user can
 *      pick a specific Reelz variant or swap a tile to a different
 *      account on the same provider.
 *
 *   2. **Favorites** — the user's saved (source, channel) tuples. Same
 *      row visual as Results so they read as one continuous list;
 *      provides the "1-click play a known-working channel" path the
 *      strip on multi-view also surfaces.
 *
 * Identity & visual model:
 *   - A heart toggle on every row lets the user save/unsave from either
 *     tab. The heart is amber (the "saved/preserved" color slot in this
 *     app's palette), to stay clear of cyan (refresh) / emerald (test/
 *     good) / red (error).
 *   - Each row carries a left-edge source-type rail (xtream=blue,
 *     stalker=violet, m3u=emerald) for instant source recognition.
 *   - The active (now-playing) row gets an emerald rail with a pulsing
 *     dot at the top to mark it as the slot already on screen.
 *
 * The modal does NOT ffprobe candidates; it lists them straight from
 * /api/live-events/channel-candidates so the open is instant. Picking
 * one calls `onPick(channel)`; validation happens at play time and the
 * existing find-alternative loop kicks in if the picked stream is dead.
 *
 * Props:
 *   isOpen, onClose, title, subtitle, loading, error, candidates,
 *   onPick(channel) → boolean,
 *   currentChannelId, currentSourceId,
 *   favorites           — list of saved favorites (from useFavorites)
 *   favoritesLoading
 *   isFavorite(sId,cId) → boolean
 *   onToggleFavorite(channel) → promise
 */
const ChannelPickerModal = ({
  isOpen,
  isVisible,            // separate from isOpen so we can refocus on each restore
  onAfterPick,          // page wires this to minimize-on-success
  subtitle,
  loading = false,
  error = null,
  candidates = [],
  onPick,
  onTestChannel,
  sessionId,
  onSearch = null,      // (query) => void — runs a fresh backend search
  currentQuery = null,  // last query that produced the current candidates
  currentChannelId = null,
  currentSourceId = null,
  favorites = [],
  favoritesLoading = false,
  isFavorite = () => false,
  onToggleFavorite = null,
  onStatusChange = null,
  autoFocusRef = null   // page can mirror this to DrawerShell's onVisibleFocus
}) => {
  // `filter` is the live input value. It does double duty:
  //   - while typing: client-side narrowing of the visible rows
  //   - on Enter: triggers onSearch(filter) which re-queries the
  //     backend and replaces `candidates` (loadingstate handled by
  //     parent)
  // The two roles share one input because that's how every halfway
  // decent search UI works (Spotlight, VSCode command palette, etc.)
  // — type to scope, Enter to commit.
  const [filter, setFilter] = useState('');
  const [pickingId, setPickingId] = useState(null);
  // Per-row pending heart toggle keyed by `${sourceId}::${channelId}`,
  // so a rapid double-click can't fire two toggles for the same row.
  const [pendingFavKey, setPendingFavKey] = useState(null);
  const inputRef = useRef(null);

  // Active tab. When the modal opens we want to land on whichever tab
  // is most relevant: Results if a query is running, Favorites if the
  // user is browsing with no candidates and has favorites saved.
  const [activeTab, setActiveTab] = useState('results');

  // First-mount: pre-fill the input with the current backend query
  // so the user can immediately edit + press Enter to re-search
  // (e.g. "nhl" → tweak to "nhl network") instead of typing from
  // scratch. Choose default tab once on mount.
  useEffect(() => {
    if (!isOpen) return;
    setFilter(currentQuery || '');
    setPickingId(null);
    setPendingFavKey(null);
    const shouldShowFavoritesFirst =
      candidates.length === 0 && !loading && favorites.length > 0;
    setActiveTab(shouldShowFavoritesFirst ? 'favorites' : 'results');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // When a fresh backend search lands (currentQuery changes — e.g.,
  // the user submits a new query from the TopBar while the drawer
  // is docked), sync the filter input to match. We unconditionally
  // overwrite the local filter because the alternative ("preserve
  // mid-typing") leaves the input out of sync with the results
  // permanently when the user searches from outside the drawer
  // — which was the bug report.
  useEffect(() => {
    if (!currentQuery) return;
    setFilter(currentQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentQuery]);

  // Visible→true (open OR restore): refocus the filter input so the
  // user can start typing immediately after popping the drawer back.
  useEffect(() => {
    if (!isVisible) return;
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [isVisible]);

  // Expose the focus method to the parent so DrawerShell can refocus
  // on restore (this is the bridge between the drawer wrapper and
  // the input deep inside the modal body).
  useEffect(() => {
    if (!autoFocusRef) return;
    autoFocusRef.current = {
      focus: () => inputRef.current?.focus()
    };
  }, [autoFocusRef]);

  // Report status to the dock. Deliberately omit `onStatusChange` from
  // the deps — the parent passes an inline arrow that has a fresh
  // identity every render, which would trigger an infinite loop here
  // (the effect fires → setStatus → parent re-renders → new callback
  // identity → effect re-fires). The setStatus implementation in
  // usePanelManager is idempotent so calling it with the same payload
  // multiple times is harmless.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!onStatusChange) return;
    if (loading) onStatusChange({ kind: 'working', text: 'Searching…' });
    else if (error) onStatusChange({ kind: 'error', text: 'Error' });
    else if (candidates.length > 0) onStatusChange({ kind: 'idle', text: `${candidates.length} results` });
    else onStatusChange({ kind: 'idle', text: favorites.length ? `${favorites.length} favs` : 'Idle' });
  }, [loading, error, candidates.length, favorites.length]);

  const filterRow = (row) => {
    const f = filter.trim().toLowerCase();
    if (!f) return true;
    return [row.name, row.sourceName, row.category, row.sourceUsername, row.sourceMac, row.sourceUrl]
      .filter(Boolean)
      .some((s) => String(s).toLowerCase().includes(f));
  };

  const filteredCandidates = useMemo(
    () => candidates.filter(filterRow),
    [candidates, filter]
  );
  // How many DISTINCT channel names the visible rows collapse to — the rows
  // are per-account duplicates of these. Shown in the count header so the
  // user understands "22 matches" is really "2 channels across your accounts"
  // without us hiding any of the per-account picks.
  const distinctNameCount = useMemo(
    () => new Set(filteredCandidates.map((c) => String(c.name || '').toLowerCase().trim())).size,
    [filteredCandidates]
  );
  const filteredFavorites = useMemo(
    () => favorites.map(favoriteToChannel).filter(filterRow),
    [favorites, filter]
  );

  const {
    testResults, testingKey, previewChannel, setPreviewChannel, handleTest,
    autoFinding, autoFindProgress, stopAutoFind, runAutoFind
  } = usePickerTests({ onTestChannel });

  if (!isOpen) return null;

  const handlePick = async (channel) => {
    if (!onPick || pickingId) return;
    const key = `${channel.sourceId}::${channel.id}`;
    setPickingId(key);
    try {
      const ok = await onPick(channel);
      // Successful play → minimize (parent's call). The drawer stays
      // mounted so a follow-up search is one keystroke away.
      if (ok) onAfterPick?.();
    } finally {
      setPickingId(null);
    }
  };

  const handleHeart = async (e, channel) => {
    e.stopPropagation();
    e.preventDefault();
    if (!onToggleFavorite) return;
    const key = `${channel.sourceId}::${channel.id}`;
    if (pendingFavKey) return;
    setPendingFavKey(key);
    try { await onToggleFavorite(channel); }
    finally { setPendingFavKey(null); }
  };

  // ─── Tab body selection ─────────────────────────────────────────────

  const isFavoritesTab = activeTab === 'favorites';
  const tabRows = isFavoritesTab ? filteredFavorites : filteredCandidates;
  const tabLoading = isFavoritesTab ? favoritesLoading : loading;
  const tabError = isFavoritesTab ? null : error;
  const tabTotal = isFavoritesTab ? favorites.length : candidates.length;
  const tabShown = tabRows.length;

  // Submit a new backend search. Only fires when:
  //   - onSearch is wired (not in alt-sources-only mode)
  //   - the input has ≥2 chars
  //   - the value actually differs from currentQuery (no point
  //     re-querying for the same string)
  // Also clears the local filter so the new results show in full
  // (filter is preserved across the round-trip otherwise feels stale).
  const submitSearch = () => {
    if (!onSearch) return;
    const q = filter.trim();
    if (q.length < 2) return;
    if (currentQuery && q.toLowerCase() === currentQuery.toLowerCase()) {
      // Same query — no-op to avoid burning a backend cycle; refocus
      // the input so the user can keep editing.
      inputRef.current?.focus();
      return;
    }
    onSearch(q);
  };

  const hasFilterDivergence =
    onSearch &&
    filter.trim().length >= 2 &&
    currentQuery &&
    filter.trim().toLowerCase() !== currentQuery.toLowerCase();

  return (
    <div className="flex-1 min-h-0 flex flex-col">
        {subtitle && (
          <div className="flex-shrink-0 px-4 py-2 border-b border-slate-800/60">
            <p className="text-[11px] text-slate-400 truncate" title={subtitle}>{subtitle}</p>
          </div>
        )}

      <PickerSearchBar
        inputRef={inputRef}
        filter={filter}
        setFilter={setFilter}
        onSearch={onSearch}
        submitSearch={submitSearch}
        hasFilterDivergence={hasFilterDivergence}
        currentQuery={currentQuery}
        isFavoritesTab={isFavoritesTab}
        setActiveTab={setActiveTab}
        tabLoading={tabLoading}
        tabShown={tabShown}
        tabTotal={tabTotal}
        candidates={candidates}
        loading={loading}
        favorites={favorites}
        favoritesLoading={favoritesLoading}
        onTestChannel={onTestChannel}
        filteredCandidates={filteredCandidates}
        autoFinding={autoFinding}
        autoFindProgress={autoFindProgress}
        stopAutoFind={stopAutoFind}
        runAutoFind={runAutoFind}
      />

      {/* Body — fills the remaining drawer height. */}
      <div
        className="flex-1 overflow-y-auto px-3 pb-3 pt-2 [scrollbar-width:thin] [scrollbar-color:rgb(51_65_85)_transparent]"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {tabLoading ? (
          <LoadingState scope={isFavoritesTab ? 'favorites' : 'results'} />
        ) : tabError ? (
          <ErrorState message={tabError} />
        ) : tabRows.length === 0 ? (
          <EmptyState
            scope={isFavoritesTab ? 'favorites' : 'results'}
            filtered={Boolean(filter)}
            totalCount={tabTotal}
          />
        ) : (
          <>
            {!isFavoritesTab && !filter && (
              <div className="px-1.5 pb-2 text-[11px] text-slate-500">
                Showing <span className="text-slate-300 font-medium">all {tabShown}</span> live match{tabShown === 1 ? '' : 'es'}
                {distinctNameCount !== tabShown && (
                  <> · <span className="text-slate-300 font-medium">{distinctNameCount}</span> channel{distinctNameCount === 1 ? '' : 's'} across your accounts</>
                )}
              </div>
            )}
            <ul className="space-y-1">
              {tabRows.map((c) => (
                <PickerRow
                  key={`${c.sourceId}::${c.id}`}
                  c={c}
                  pickingId={pickingId}
                  currentChannelId={currentChannelId}
                  currentSourceId={currentSourceId}
                  isFavorite={isFavorite}
                  pendingFavKey={pendingFavKey}
                  testResults={testResults}
                  testingKey={testingKey}
                  onTestChannel={onTestChannel}
                  onToggleFavorite={onToggleFavorite}
                  handlePick={handlePick}
                  handleTest={handleTest}
                  handleHeart={handleHeart}
                />
              ))}
            </ul>
          </>
        )}
      </div>

      {/* Footer */}
      <div className="flex-shrink-0 px-4 py-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] uppercase tracking-[0.16em] text-slate-500">
        <span className="font-mono normal-case tracking-normal text-[11px] text-slate-500 truncate">
          {tabLoading
            ? (isFavoritesTab ? 'Loading favorites…' : 'Scanning your sources…')
            : tabTotal === 0
            ? (isFavoritesTab ? 'No favorites saved' : 'No matches')
            : filter
            ? `${tabShown} of ${tabTotal} match`
            : `${tabTotal} ${isFavoritesTab ? (tabTotal === 1 ? 'favorite' : 'favorites') : (tabTotal === 1 ? 'source' : 'sources')}`}
        </span>
        <span className="flex items-center gap-1.5 flex-shrink-0">
          <kbd className="px-1 py-px rounded border border-slate-800 bg-slate-900 font-mono text-[9px] text-slate-500 normal-case tracking-normal">
            Esc
          </kbd>
          <span className="text-slate-700 normal-case tracking-normal">min</span>
        </span>
      </div>

      {/* Preview — outside the scrolling body so it stays put while the
          list moves underneath it. */}
      {previewChannel && (
        <PickerPreview
          channel={previewChannel}
          sessionId={sessionId}
          verdict={testResults[`${previewChannel.sourceId}::${previewChannel.id}`]}
          onClose={() => setPreviewChannel(null)}
          adding={pickingId === `${previewChannel.sourceId}::${previewChannel.id}`}
          onAdd={() => handlePick(previewChannel)}
        />
      )}
    </div>
  );
};

// React.memo prevents needless re-renders when the parent
// re-renders for unrelated reasons (commercial-orchestrator ticks,
// keystrokes in the topbar, panel-manager status updates on other
// drawers). The parent passes stable callbacks now, so the default
// shallow prop comparison is sufficient.
export default React.memo(ChannelPickerModal);
