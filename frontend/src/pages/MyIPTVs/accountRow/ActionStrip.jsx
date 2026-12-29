import React from 'react';
import { createPortal } from 'react-dom';
import { ActionButton, icons } from './parts';

// Col 7 — Action strip. Fixed 17rem track (see
// ACCOUNT_GRID_TEMPLATE comment); right-aligned content via
// justify-end so View/Chevron hug the section's right edge.
// Hairline divider is rendered on the Streams cell's right
// edge instead of here so header and rows align identically.
const ActionStrip = ({
  source,
  expanded,
  setExpanded,
  copied,
  handleCopyCredentials,
  isRefreshActive,
  isRefreshing,
  isTesting,
  refreshMenu,
  onRefreshSource,
  handleRefresh,
  onTestStreams,
  handleTest,
  setShowEditCredentials,
  setIsEditingNickname,
  setShowDeleteConfirm,
  onViewChannels,
}) => {
  const { refreshMenuAt, setRefreshMenuAt, refreshMenuOpen, refreshButtonRef, refreshMenuRef, toggleRefreshMenu } = refreshMenu;
  return (
    <div className="flex items-center justify-end gap-0.5 shrink-0 md:self-stretch md:pl-2">
      {/* Copy stays always-visible — it's the most common "export to notes" action. */}
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); handleCopyCredentials(); }}
        title={copied ? 'Copied to clipboard' : 'Copy login info'}
        aria-label="Copy login info"
        className={`shrink-0 p-1.5 rounded-md transition-colors ${
          copied
            ? 'text-emerald-300 bg-emerald-500/10'
            : 'text-slate-500 hover:bg-slate-800/80 hover:text-slate-200'
        }`}
      >
        {copied ? icons.check : icons.copy}
      </button>

      <div className={`flex items-center gap-0.5 ${
        isRefreshActive || isTesting || refreshMenuOpen
          ? 'opacity-100'
          : 'opacity-0 touch-show group-hover/row:opacity-100 focus-within:opacity-100'
      } transition-opacity`}>
        {(source.type === 'xtream' || source.type === 'stalker') && (
          <>
            <span ref={refreshButtonRef} className="inline-flex">
              <ActionButton
                onClick={() => (onRefreshSource ? toggleRefreshMenu() : handleRefresh())}
                disabled={isRefreshActive || isTesting}
                spinning={isRefreshActive}
                title={onRefreshSource ? 'Refresh this account…' : 'Refresh'}
              >
                {icons.refresh}
              </ActionButton>
              {refreshMenuOpen && createPortal(
                <div role="menu" aria-label="Refresh this account" ref={refreshMenuRef}
                  onClick={(e) => e.stopPropagation()}
                  style={{ position: 'fixed', ...refreshMenuAt }}
                  className="z-[70] w-52 rounded-md bg-slate-900 py-1 shadow-2xl ring-1 ring-slate-700">
                  <div className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Refresh this account</div>
                  {[['all', 'Everything', 'Channels, then movies and TV series'], ['channels', 'Channels', 'Live channels and account info'],
                    ['movies', 'Movies', 'Movie catalog only'], ['series', 'TV Series', 'TV series catalog only']].map(([mode, label, hint]) => (
                    <button key={mode} type="button" role="menuitem" title={hint}
                      onClick={() => { setRefreshMenuAt(null); onRefreshSource(source, mode); }}
                      className="block w-full px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800 focus:bg-slate-800 focus:outline-none">
                      {label}
                      <span className="block text-[10.5px] text-slate-500">{hint}</span>
                    </button>
                  ))}
                </div>,
                document.body
              )}
            </span>
            {onTestStreams && (
              <ActionButton onClick={handleTest} disabled={isRefreshing || isTesting} spinning={isTesting} title="Test streams" accent="emerald">
                {icons.test}
              </ActionButton>
            )}
          </>
        )}
        {source.type === 'xtream' && (
          <ActionButton onClick={() => setShowEditCredentials(true)} title="Edit credentials" accent="amber">
            {icons.creds}
          </ActionButton>
        )}
        <ActionButton onClick={() => setIsEditingNickname(true)} title="Rename">
          {icons.edit}
        </ActionButton>
        <ActionButton
          onClick={() => (expanded ? setShowDeleteConfirm(true) : (setExpanded(true), setShowDeleteConfirm(true)))}
          title="Delete"
          accent="red"
        >
          {icons.trash}
        </ActionButton>
      </div>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onViewChannels?.(source); }}
        title="View channels"
        className="ml-1 inline-flex items-center gap-1 rounded-md border border-transparent px-2 py-1 text-xs font-semibold text-blue-300 hover:bg-blue-500/10 hover:border-blue-500/30 transition-colors"
      >
        View{icons.view}
      </button>
      <span className={`ml-1 text-slate-600 transition-transform ${expanded ? 'rotate-180' : ''}`}>
        {icons.chevron}
      </span>
    </div>
  );
};

export default ActionStrip;
