import React, { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../../utils/apiClient';
import useYouTubeFavorites from '../../hooks/multiview/useYouTubeFavorites';
import { UrlTab, SearchTab, FavoritesTab } from './YouTube/YouTubeTabs';
import { TabButton } from './YouTube/YouTubeBits';

/**
 * YouTubeModal — multi-view drawer for adding YouTube channels as tiles.
 *
 * Three modes, switchable via tabs:
 *
 *   1. URL / handle      — paste any youtube.com URL, @handle, or UC…
 *                          channel id. Resolve via yt-dlp, then either
 *                          "Add now" or "Save as favorite + add".
 *   2. Search             — yt-dlp ytsearch. Returns up to 8 channel
 *                          candidates with name, avatar, sample video.
 *   3. Favorites          — saved channels. One-click play; rename or
 *                          remove via the row's overflow controls.
 *                          Live-status probe shows a LIVE / OFFLINE dot.
 *
 * Visual language matches ChannelPickerModal: dense rows with a
 * left-edge rail (red for YouTube, to keep distinct from the other
 * drawer accents), 36px avatar, name + handle, action chips on the
 * right. Tabs reuse the same TabButton visual idiom.
 *
 * Props:
 *   isOpen         — mount flag from panel manager
 *   isVisible      — focus management
 *   onPick(stream) — fires with a fully-shaped multi-view stream
 *                    payload (sourceType='youtube', etc.); parent
 *                    forwards to multi-view's normal add-stream path.
 *   onAfterPick    — minimize the drawer on success
 *   onStatusChange — drawer dock status
 *   autoFocusRef   — input focus bridge for DrawerShell
 */
const YouTubeModal = ({
  isOpen,
  isVisible,
  onPick,
  onAfterPick,
  onStatusChange,
  autoFocusRef = null
}) => {
  const [activeTab, setActiveTab] = useState('url');
  const [pickingId, setPickingId] = useState(null);

  const inputRef = useRef(null);

  // URL / handle resolve state
  const [urlInput, setUrlInput] = useState('');
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState(null);
  const [resolvedChannel, setResolvedChannel] = useState(null);

  // Search state
  const [searchInput, setSearchInput] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(null);
  const [searchResults, setSearchResults] = useState([]);
  const [searchLastQuery, setSearchLastQuery] = useState(null);

  const favs = useYouTubeFavorites({ enabled: isOpen });

  // Refocus the active tab's input when the drawer becomes visible.
  useEffect(() => {
    if (!isVisible) return;
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [isVisible, activeTab]);

  // Bridge focus method to DrawerShell.
  useEffect(() => {
    if (!autoFocusRef) return;
    autoFocusRef.current = { focus: () => inputRef.current?.focus() };
  }, [autoFocusRef]);

  // Probe live status on favorites once when the favorites tab is opened.
  const probedRef = useRef(false);
  useEffect(() => {
    if (activeTab === 'favorites' && !probedRef.current && favs.favorites.length > 0) {
      probedRef.current = true;
      favs.probeLiveStatuses();
    }
  }, [activeTab, favs.favorites.length, favs.probeLiveStatuses]);

  // Report status to the dock.
  useEffect(() => {
    if (!onStatusChange) return;
    if (activeTab === 'url') {
      if (resolving) onStatusChange({ kind: 'working', text: 'Resolving…' });
      else if (resolvedChannel) onStatusChange({ kind: 'idle', text: resolvedChannel.isLive ? 'LIVE' : 'Resolved' });
      else if (resolveError) onStatusChange({ kind: 'error', text: 'Error' });
      else onStatusChange({ kind: 'idle', text: 'URL' });
    } else if (activeTab === 'search') {
      if (searching) onStatusChange({ kind: 'working', text: 'Searching…' });
      else if (searchResults.length > 0) onStatusChange({ kind: 'idle', text: `${searchResults.length} channels` });
      else if (searchError) onStatusChange({ kind: 'error', text: 'Error' });
      else onStatusChange({ kind: 'idle', text: 'Search' });
    } else {
      if (favs.loading) onStatusChange({ kind: 'working', text: 'Loading…' });
      else onStatusChange({ kind: 'idle', text: favs.favorites.length ? `${favs.favorites.length} saved` : 'Favorites' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, resolving, resolvedChannel?.channelId, resolveError, searching, searchResults.length, searchError, favs.loading, favs.favorites.length]);

  /* ────────── Search ────────── */

  const handleSearch = useCallback(async (raw) => {
    const q = (raw ?? searchInput).trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    setSearchLastQuery(q);
    try {
      const r = await apiClient.get(`/youtube/search`, { params: { q, limit: 8 } });
      setSearchResults(Array.isArray(r.data?.results) ? r.data.results : []);
    } catch (e) {
      setSearchError(e.response?.data?.error || e.message);
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  }, [searchInput]);

  /* ────────── Resolve a URL / handle ────────── */

  // The resolve endpoint only accepts a URL, @handle, or UC… channel id, so a
  // bare name like "dads gone" is rejected. But users type channel NAMES into
  // this box expecting it to find the channel, so when the input isn't a
  // resolvable target, route it to Search instead of erroring out.
  const looksLikeYouTubeTarget = (s) =>
    /youtu\.?be|youtube\.com/i.test(s) ||
    /^https?:\/\//i.test(s) ||
    /^@[\w.-]+$/.test(s) ||
    /^UC[\w-]{20,}$/.test(s);

  const handleResolve = useCallback(async (raw) => {
    const input = (raw ?? urlInput).trim();
    if (!input) return;
    if (!looksLikeYouTubeTarget(input)) {
      setActiveTab('search');
      setSearchInput(input);
      handleSearch(input);
      return;
    }
    setResolving(true);
    setResolveError(null);
    setResolvedChannel(null);
    try {
      const r = await apiClient.post('/youtube/resolve', { input });
      const ch = r.data?.channel;
      if (!ch) throw new Error('No channel data returned.');
      setResolvedChannel(ch);
    } catch (e) {
      setResolveError(e.response?.data?.error || e.message);
    } finally {
      setResolving(false);
    }
  }, [urlInput, handleSearch]);

  /* ────────── Convert channel info → multi-view stream payload ────────── */

  const buildStream = useCallback((channel) => ({
    id: channel.channelId,
    name: channel.customName || channel.name || 'YouTube channel',
    logo: channel.avatarUrl || null,
    url: channel.channelUrl || `https://www.youtube.com/channel/${channel.channelId}`,
    sourceId: 0,                       // sentinel — non-IPTV source
    sourceType: 'youtube',
    sourceName: 'YouTube',
    sourceUrl: channel.channelUrl || null,
    sourceUsername: null,
    sourcePassword: null,
    sourceMac: null,
    // YouTube-specific extras (frontend tile uses these to render
    // OFFLINE state without re-resolving).
    ytChannelId: channel.channelId,
    ytHandle: channel.handle || null
  }), []);

  const handlePick = useCallback(async (channel) => {
    if (!onPick) return false;
    const stream = buildStream(channel);
    setPickingId(channel.channelId);
    try {
      const ok = await onPick(stream);
      if (ok && onAfterPick) onAfterPick();
      return ok;
    } finally {
      setPickingId(null);
    }
  }, [onPick, onAfterPick, buildStream]);

  const handleSaveAndAdd = useCallback(async (channel) => {
    setPickingId(channel.channelId);
    try {
      await favs.addFavorite(channel);
      await handlePick(channel);
    } finally {
      setPickingId(null);
    }
  }, [favs, handlePick]);

  const handleSaveOnly = useCallback(async (channel) => {
    setPickingId(channel.channelId);
    try {
      await favs.addFavorite(channel);
    } finally {
      setPickingId(null);
    }
  }, [favs]);

  if (!isOpen) return null;

  return (
    <div className="flex flex-col h-full bg-slate-950">
      {/* ───────── Header / tabs ───────── */}
      <div className="flex-shrink-0 px-3 pt-3 pb-2 border-b border-slate-800/80">
        <div className="flex items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900/60 p-0.5">
            <TabButton
              active={activeTab === 'url'}
              onClick={() => setActiveTab('url')}
              label="URL"
              accentColor="rose"
            />
            <TabButton
              active={activeTab === 'search'}
              onClick={() => setActiveTab('search')}
              label="Search"
              accentColor="rose"
              count={searchResults.length}
            />
            <TabButton
              active={activeTab === 'favorites'}
              onClick={() => setActiveTab('favorites')}
              label="Favorites"
              accentColor="amber"
              count={favs.favorites.length}
              loading={favs.loading}
              icon={
                <svg viewBox="0 0 24 24" className="w-3 h-3" fill="currentColor">
                  <path d="M12 21s-7.5-4.7-9.6-9.4C1.1 8.4 3.4 5 7 5c2 0 3.8 1.1 5 2.7C13.2 6.1 15 5 17 5c3.6 0 5.9 3.4 4.6 6.6C19.5 16.3 12 21 12 21z" />
                </svg>
              }
            />
          </div>
        </div>
      </div>

      {/* ───────── Body ───────── */}
      <div className="flex-1 overflow-y-auto px-3 pb-3 pt-3 [scrollbar-width:thin] [scrollbar-color:rgb(51_65_85)_transparent]">
        {activeTab === 'url' && (
          <UrlTab
            inputRef={inputRef}
            urlInput={urlInput}
            setUrlInput={setUrlInput}
            resolving={resolving}
            resolveError={resolveError}
            resolvedChannel={resolvedChannel}
            onResolve={handleResolve}
            onPick={handlePick}
            onSaveAndAdd={handleSaveAndAdd}
            onSaveOnly={handleSaveOnly}
            isFavorite={favs.isFavorite}
            pickingId={pickingId}
          />
        )}

        {activeTab === 'search' && (
          <SearchTab
            inputRef={inputRef}
            searchInput={searchInput}
            setSearchInput={setSearchInput}
            searching={searching}
            searchError={searchError}
            searchResults={searchResults}
            searchLastQuery={searchLastQuery}
            onSearch={handleSearch}
            onPick={handlePick}
            onSaveAndAdd={handleSaveAndAdd}
            onSaveOnly={handleSaveOnly}
            isFavorite={favs.isFavorite}
            pickingId={pickingId}
          />
        )}

        {activeTab === 'favorites' && (
          <FavoritesTab
            favorites={favs.favorites}
            loading={favs.loading}
            error={favs.error}
            statusLoading={favs.statusLoading}
            liveStatusById={favs.liveStatusById}
            onPick={handlePick}
            onRefreshStatuses={favs.probeLiveStatuses}
            onRemove={favs.removeFavorite}
            onRename={favs.renameFavorite}
            pickingId={pickingId}
          />
        )}
      </div>

      {/* ───────── Footer ───────── */}
      <div className="flex-shrink-0 px-4 py-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] uppercase tracking-[0.16em] text-slate-500">
        <span className="font-mono normal-case tracking-normal text-[11px] text-slate-500 truncate">
          {activeTab === 'url'
            ? 'YouTube URL, @handle, or UC channel id'
            : activeTab === 'search'
            ? (searchLastQuery ? `Results for "${searchLastQuery}"` : 'Type a search term and press Enter')
            : `${favs.favorites.length} saved YouTube channel${favs.favorites.length === 1 ? '' : 's'}`}
        </span>
        <span className="flex items-center gap-1.5 flex-shrink-0">
          <kbd className="px-1 py-px rounded border border-slate-800 bg-slate-900 font-mono text-[9px] text-slate-500 normal-case tracking-normal">Esc</kbd>
          <span className="text-slate-700 normal-case tracking-normal">min</span>
        </span>
      </div>
    </div>
  );
};

export default React.memo(YouTubeModal);
