import React from 'react';
import { useCatalog } from './hooks/useCatalog';
import FacetBar, { ActiveFilters } from './FacetBar';
import CatalogTable from './CatalogTable';
import BulkBar from './BulkBar';
import PiPPlayer from './PiPPlayer';
import AutoTestPiPPlayer from './AutoTestPiPPlayer';
import { useAutoFind } from './hooks/useAutoFind';
import { addToMultiview } from '../../utils/multiviewManager';
import { showToast } from '../Toast';

/**
 * ChannelsView - every account copy of every channel, narrowed by search and
 * filters with counts, each copy with its last real feed test (2026-11-23,
 * the faceted table chosen from the redesign mocks).
 * @param {string} sessionId - Session ID for fetching channel data
 * @param {Function} onChannelSelect - Callback when a channel is clicked
 * @param {object} selectedChannel - Currently selected channel
 * @param {object} matchedChannels - Matched channel data
 * @param {object} sourceFilter - IPTV source to filter by (optional)
 * @param {array} availableSources - List of available IPTV sources
 * @param {Function} onSourceChange - Callback when source selection changes
 */
// A table row as the channel object the player, Watch and Multi-View take.
const toChannel = (row) => ({
  id: row.id,
  sourceId: row.sourceId,
  name: row.name,
  logo: row.logo,
  url: row.url,
  tvgId: row.tvgId,
  groupTitle: row.groupTitle,
  sourceName: row.sourceName,
  sourceType: row.sourceType,
});

const ChannelsView = ({ sessionId, onChannelSelect, selectedChannel, matchedChannels = {}, sourceFilter = null, availableSources = [], onSourceChange }) => {
  const [pipChannel, setPipChannel] = React.useState(null);

  // Handle PiP preview. Stable, so the memoized table rows don't all
  // re-render on every keystroke in the search box.
  const handlePipPreview = React.useCallback((channel) => {
    setPipChannel(channel);
  }, []);

  const handleClosePip = () => {
    setPipChannel(null);
  };

  const c = useCatalog({ initialSourceId: sourceFilter?.id || null });
  // Rows as the channel objects the player, Watch and Multi-View take.
  const channels = React.useMemo(() => c.rows.map(toChannel), [c.rows]);
  const previewRow = React.useCallback((row) => handlePipPreview(toChannel(row)), [handlePipPreview]);
  const playRow = React.useCallback((row) => onChannelSelect && onChannelSelect(toChannel(row)), [onChannelSelect]);
  const [adding, setAdding] = React.useState(false);
  const addSelectedToMultiView = React.useCallback(async (rows) => {
    setAdding(true);
    let added = 0;
    for (const row of rows) {
      try { if (await addToMultiview(toChannel(row))) added += 1; } catch (_e) { /* counted as not added */ }
    }
    setAdding(false);
    window.dispatchEvent(new Event('multiviewUpdate'));
    showToast(added === rows.length ? `Added ${added} to Multi-View.` : `Added ${added} of ${rows.length} to Multi-View.`, added ? 'success' : 'error');
    c.clearSelection();
  }, [c]);

  const { autoTesting, currentTestIndex, showAutoTestPlayer, autoTestChannel, foundWorkingChannel,
    channelsRef, handleAutoTest, handleNextChannel, handleStopAutoTest } = useAutoFind({ channels, sessionId });

  if (!sessionId) {
    return (
      <div className="min-h-[calc(100vh-5rem)] bg-slate-950 flex items-center justify-center px-6">
        <div className="max-w-md text-center space-y-5">
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-slate-200">No active session</h2>
            <p className="text-[13px] text-slate-500 leading-relaxed">
              Load an IPTV source from the configuration page to start browsing channels.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 h-7 px-3 rounded-md border border-amber-500/30 bg-amber-500/[0.06] font-mono text-[10px] uppercase tracking-[0.18em] text-amber-300">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            Waiting for data
          </div>
        </div>
      </div>
    );
  }

  return (
    // h-full, not a viewport calc: the app shell now hands <main> a definite
    // height, so filling the parent exactly is both simpler and correct at
    // every window size. Subtracting a guessed chrome height left dead space
    // below the panes whenever the guess was too generous.
    <div className="relative flex flex-col h-full overflow-hidden bg-slate-950 text-slate-100">
      {/* ── HEADER ── */}
      <div className="flex-shrink-0 border-b border-slate-800/70 px-6 pt-5 pb-4">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h1
              className="text-[28px] font-extrabold text-slate-50 leading-none tracking-[-0.02em]"
              style={{ fontFamily: '"Bricolage Grotesque", system-ui, sans-serif' }}
            >
              Channels
            </h1>
            <div className="mt-2 font-mono text-[10.5px] uppercase tracking-[0.22em] tabular-nums text-slate-400">
              {c.error && c.rows.length === 0 ? (
                <span role="alert" className="text-rose-300 normal-case tracking-normal inline-flex items-center gap-2">
                  Couldn't load channels: {c.error}
                  <button
                    type="button"
                    onClick={c.retry}
                    className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-cyan-300 underline underline-offset-2 hover:text-cyan-200"
                  >
                    Retry
                  </button>
                </span>
              ) : c.stale || (c.loading && c.rows.length === 0) ? (
                <span className="text-cyan-300/80">{c.search.trim() ? 'Searching…' : 'Loading channels'}</span>
              ) : (
                <>
                  <span className="text-slate-200">{c.rows.length.toLocaleString()}{c.hasMore ? '+' : ''}</span>
                  <span className="ml-1.5">shown</span>
                  {c.facets?.total != null && (
                    <span className="ml-1.5">
                      · {c.facets.total.toLocaleString()} {c.search.trim() ? 'match' : 'channel copies on your accounts'}
                    </span>
                  )}
                  <span className="ml-1.5 normal-case tracking-normal text-slate-500" title="Rows like '##### ESPN PLAY #####' and channels with no name are left out of the table.">
                    · divider and nameless rows hidden
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleAutoTest}
              disabled={channels.length === 0 || autoTesting}
              className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-md border font-mono text-[11px] font-bold uppercase tracking-[0.18em] transition ${
                autoTesting
                  ? 'border-cyan-500/50 bg-cyan-500/[0.12] text-cyan-200 cursor-wait'
                  : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:text-slate-100 hover:border-slate-700 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-slate-300 disabled:hover:border-slate-800'
              }`}
              title={autoTesting ? 'Searching for a working stream…' : 'Test channels in order until one plays successfully'}
            >
              {autoTesting ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                  <span>Testing</span>
                </>
              ) : (
                <>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                    <circle cx="11" cy="11" r="7" />
                    <path d="M21 21l-4.35-4.35" />
                    <polygon points="9 8 14 11 9 14" fill="currentColor" stroke="none" />
                  </svg>
                  <span>Auto-Find</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* ── FILTERS, SELECTION, TEST PROGRESS ── */}
      <div className="flex-shrink-0 border-b border-slate-800/70 px-6 py-3 space-y-2.5">
        <FacetBar c={c} />
        <ActiveFilters c={c} />
        <BulkBar c={c} onAddToMultiView={addSelectedToMultiView} adding={adding} />
        {c.error && c.rows.length > 0 && (
          <p role="alert" className="text-[12.5px] text-rose-300">
            Couldn't load more channels: {c.error}{' '}
            <button type="button" onClick={c.retry} className="text-cyan-300 underline underline-offset-2">Retry</button>
          </p>
        )}
      </div>

      {/* ── TABLE ── */}
      <div className="relative flex-1 min-h-0 overflow-hidden px-6">
        <CatalogTable c={c} onPreview={previewRow} onPlay={playRow} />
      </div>

      {/* PiP Player for Preview */}
      {pipChannel && !autoTesting && (
        <PiPPlayer
          channel={pipChannel}
          sessionId={sessionId}
          onClose={handleClosePip}
        />
      )}

      {/* PiP Player for Auto-Test */}
      {showAutoTestPlayer && autoTestChannel && (
        <AutoTestPiPPlayer
          channel={autoTestChannel}
          sessionId={sessionId}
          currentIndex={currentTestIndex}
          totalChannels={channelsRef.current.length}
          onSkip={handleNextChannel}
          onStop={handleStopAutoTest}
          isActive={autoTesting}
          foundWorking={foundWorkingChannel}
        />
      )}
    </div>
  );
};

// Auto-Test PiP Player Component - memoized to prevent unnecessary re-renders
export default ChannelsView;
