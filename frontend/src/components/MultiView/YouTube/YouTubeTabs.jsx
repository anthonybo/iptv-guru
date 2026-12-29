import React from 'react';
import ChannelRow from './ChannelRow';
import { HelperBlock, SpinnerBlock } from './YouTubeBits';

/* ────────── URL TAB ────────── */

export const UrlTab = ({
  inputRef, urlInput, setUrlInput, resolving, resolveError, resolvedChannel,
  onResolve, onPick, onSaveAndAdd, onSaveOnly, isFavorite, pickingId
}) => {
  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(e) => { e.preventDefault(); onResolve(); }}
        className="relative"
      >
        <input
          ref={inputRef}
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="https://youtube.com/@channel  ·  @handle  ·  UC..."
          className="w-full px-3 py-2 pr-24 rounded-lg bg-slate-900/60 ring-1 ring-slate-800 focus:ring-rose-500/40 text-slate-100 text-sm font-mono outline-none placeholder:text-slate-600"
          autoComplete="off"
          spellCheck="false"
        />
        <button
          type="submit"
          disabled={resolving || !urlInput.trim()}
          className={`absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1 rounded-md text-[11px] font-semibold uppercase tracking-[0.14em] transition ${
            resolving
              ? 'bg-rose-500/15 text-rose-300 cursor-wait'
              : urlInput.trim()
              ? 'bg-rose-500/15 hover:bg-rose-500/25 ring-1 ring-rose-500/40 text-rose-200'
              : 'bg-slate-800/50 text-slate-600 cursor-not-allowed'
          }`}
        >
          {resolving ? '…' : 'Resolve'}
        </button>
      </form>

      {resolveError && (
        <div className="px-3 py-2 rounded-lg bg-rose-500/[0.06] ring-1 ring-rose-500/25 text-xs text-rose-200 font-mono">
          {resolveError}
        </div>
      )}

      {!resolveError && !resolvedChannel && !resolving && (
        <HelperBlock>
          <p>Pastes accepted:</p>
          <ul className="mt-1.5 ml-3 space-y-0.5 font-mono text-[11px] text-slate-500">
            <li>• <span className="text-slate-400">https://youtube.com/@LofiGirl</span></li>
            <li>• <span className="text-slate-400">@LofiGirl</span></li>
            <li>• <span className="text-slate-400">UCSJ4gkVC6NrvII8umztf0Ow</span></li>
            <li>• <span className="text-slate-400">youtube.com/watch?v=...</span></li>
          </ul>
        </HelperBlock>
      )}

      {resolvedChannel && (
        <ChannelRow
          channel={resolvedChannel}
          liveOverride={resolvedChannel.isLive}
          onPick={onPick}
          onSaveAndAdd={onSaveAndAdd}
          onSaveOnly={onSaveOnly}
          isFavorited={isFavorite(resolvedChannel.channelId)}
          isPicking={pickingId === resolvedChannel.channelId}
          showDescription
        />
      )}
    </div>
  );
};

/* ────────── SEARCH TAB ────────── */

export const SearchTab = ({
  inputRef, searchInput, setSearchInput, searching, searchError, searchResults, searchLastQuery,
  onSearch, onPick, onSaveAndAdd, onSaveOnly, isFavorite, pickingId
}) => {
  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(e) => { e.preventDefault(); onSearch(); }}
        className="relative"
      >
        <input
          ref={inputRef}
          type="text"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search YouTube channels…"
          className="w-full px-3 py-2 pr-24 rounded-lg bg-slate-900/60 ring-1 ring-slate-800 focus:ring-rose-500/40 text-slate-100 text-sm outline-none placeholder:text-slate-600"
          autoComplete="off"
          spellCheck="false"
        />
        <button
          type="submit"
          disabled={searching || !searchInput.trim()}
          className={`absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1 rounded-md text-[11px] font-semibold uppercase tracking-[0.14em] transition ${
            searching
              ? 'bg-rose-500/15 text-rose-300 cursor-wait'
              : searchInput.trim()
              ? 'bg-rose-500/15 hover:bg-rose-500/25 ring-1 ring-rose-500/40 text-rose-200'
              : 'bg-slate-800/50 text-slate-600 cursor-not-allowed'
          }`}
        >
          {searching ? '…' : 'Search'}
        </button>
      </form>

      {searchError && (
        <div className="px-3 py-2 rounded-lg bg-rose-500/[0.06] ring-1 ring-rose-500/25 text-xs text-rose-200 font-mono">
          {searchError}
        </div>
      )}

      {!searching && !searchError && searchResults.length === 0 && (
        <HelperBlock>
          <p>YouTube search via yt-dlp.</p>
          <p className="mt-1 text-[11px] text-slate-600">
            Results are channels (deduped from video matches). Search takes
            2-5 seconds. Press Enter to run.
          </p>
        </HelperBlock>
      )}

      {searching && <SpinnerBlock label="Searching YouTube…" />}

      {searchResults.length > 0 && (
        <ul className="space-y-1.5">
          {searchResults.map((c) => (
            <ChannelRow
              key={c.channelId}
              channel={c}
              onPick={onPick}
              onSaveAndAdd={onSaveAndAdd}
              onSaveOnly={onSaveOnly}
              isFavorited={isFavorite(c.channelId)}
              isPicking={pickingId === c.channelId}
            />
          ))}
        </ul>
      )}
    </div>
  );
};

/* ────────── FAVORITES TAB ────────── */

export const FavoritesTab = ({
  favorites, loading, error, statusLoading, liveStatusById,
  onPick, onRefreshStatuses, onRemove, onRename, pickingId
}) => {
  if (loading) return <SpinnerBlock label="Loading favorites…" />;
  if (error) return (
    <div className="px-3 py-2 rounded-lg bg-rose-500/[0.06] ring-1 ring-rose-500/25 text-xs text-rose-200 font-mono">
      {error}
    </div>
  );
  if (favorites.length === 0) return (
    <HelperBlock>
      <p className="text-slate-300">No saved YouTube channels yet.</p>
      <p className="mt-1 text-[11px] text-slate-500">
        Resolve a URL or run a search, then tap <span className="text-amber-300/80">♥ Save</span>.
        Saved channels appear here and can be added to multi-view in one click.
      </p>
    </HelperBlock>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.16em] text-slate-600">
        <span>{favorites.length} saved · live status</span>
        <button
          type="button"
          onClick={onRefreshStatuses}
          disabled={statusLoading}
          className={`px-2 py-0.5 rounded-md font-mono text-[10px] tracking-normal normal-case transition ${
            statusLoading
              ? 'text-slate-500 cursor-wait'
              : 'text-slate-400 hover:text-cyan-300 hover:bg-cyan-500/10'
          }`}
          title="Re-probe each channel for current live status"
        >
          {statusLoading ? 'checking…' : 'refresh ↻'}
        </button>
      </div>
      <ul className="space-y-1.5">
        {favorites.map((f) => {
          const ch = {
            channelId: f.channelId,
            name: f.customName || f.name,
            handle: f.handle,
            avatarUrl: f.avatarUrl,
            channelUrl: f.channelUrl
          };
          const liveKnown = Object.prototype.hasOwnProperty.call(liveStatusById, f.channelId);
          const liveOverride = liveKnown ? liveStatusById[f.channelId] : null;
          return (
            <ChannelRow
              key={f.id}
              channel={ch}
              liveOverride={liveOverride}
              onPick={onPick}
              isPicking={pickingId === f.channelId}
              isFavorited
              onRemoveFavorite={() => onRemove(f.id)}
              onRenameFavorite={(name) => onRename(f.id, name)}
              isSavedRow
            />
          );
        })}
      </ul>
    </div>
  );
};
