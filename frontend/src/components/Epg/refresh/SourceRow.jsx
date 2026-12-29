import React, { useState, useEffect, useMemo, useRef } from 'react';
import { extractDomain, formatInt } from './messages';
import { Icon, STATUS, resolveStatusKey } from './sourceStatus';

const StatusTile = ({ statusKey }) => {
  const cfg = STATUS[statusKey];
  const IconCmp = cfg.icon;
  return (
    <div
      className={`flex-shrink-0 w-8 h-8 rounded-md ${cfg.tileBg} ring-1 ${cfg.tileRing} flex items-center justify-center`}
    >
      {IconCmp(`w-4 h-4 ${cfg.tileText} ${cfg.iconSpin ? 'animate-spin' : ''}`)}
    </div>
  );
};

const StatusChip = ({ statusKey, label }) => {
  const cfg = STATUS[statusKey];
  return (
    <span
      className={`inline-flex items-center h-5 px-1.5 rounded-md ${cfg.chipBg} ring-1 ${cfg.chipRing} ${cfg.chipText} font-mono text-[9.5px] tracking-[0.16em] uppercase`}
    >
      {label ?? cfg.label}
    </span>
  );
};

const SourceRow = ({ source, isActive, liveCounts }) => {
  const [expanded, setExpanded] = useState(false);
  // isActive overrides the row's stored status. When the modal
  // identifies a source as currently being processed (via the
  // bracket prefix in the SSE message), it should render as
  // 'refreshing' regardless of what the parent's state machine
  // last wrote. Without this override the user sees PENDING on a
  // source that's actively pulling data — exactly the bug visible
  // in the user's earlier screenshot.
  const baseStatusKey = resolveStatusKey(source);
  const statusKey =
    isActive && baseStatusKey !== 'complete' && baseStatusKey !== 'failed' && baseStatusKey !== 'disabled'
      ? 'refreshing'
      : baseStatusKey;
  const cfg = STATUS[statusKey];
  const domain = useMemo(() => extractDomain(source.url), [source.url]);

  // Scroll the active row into view when it first becomes active.
  // Block: 'center' so the row lands in the middle of the scroll
  // area rather than at the top or bottom — easier to read in a
  // long list. Behavior: 'smooth' for a non-jarring transition.
  const rowRef = useRef(null);
  useEffect(() => {
    if (isActive && rowRef.current) {
      rowRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [isActive]);

  // Right-side count/status copy. Active rows show LIVE numbers when
  // available; otherwise we fall back to the latest committed totals.
  let rightDetail;
  if (statusKey === 'complete') {
    rightDetail = (
      <span className="font-mono tabular-nums text-[11.5px] text-slate-300">
        {formatInt(source.channels)}
        <span className="text-slate-600 mx-1">·</span>
        {formatInt(source.programs)}
        <span className="text-slate-500 ml-1.5 text-[10px] uppercase tracking-[0.14em]">prog</span>
      </span>
    );
  } else if (statusKey === 'refreshing') {
    let liveText = 'Working…';
    if (liveCounts) {
      if (liveCounts.phase === 'downloading') {
        liveText = (
          <>
            <span className="text-cyan-200">{liveCounts.mb}</span>
            <span className="text-slate-500 ml-1 text-[10px] uppercase tracking-[0.14em]">MB</span>
          </>
        );
      } else if (liveCounts.phase === 'parsing') {
        liveText = (
          <>
            <span className="text-cyan-200">{liveCounts.channels}</span>
            <span className="text-slate-600 mx-1">·</span>
            <span className="text-cyan-200">{liveCounts.programs}</span>
            <span className="text-slate-500 ml-1.5 text-[10px] uppercase tracking-[0.14em]">prog</span>
          </>
        );
      } else if (liveCounts.phase === 'inserting') {
        liveText = (
          <>
            <span className="text-slate-500 text-[10px] uppercase tracking-[0.14em] mr-1">insert</span>
            <span className="text-cyan-200">{liveCounts.channels}</span>
          </>
        );
      }
    }
    rightDetail = (
      <span className="font-mono tabular-nums text-[11.5px] text-cyan-200">{liveText}</span>
    );
  } else if (statusKey === 'failed') {
    rightDetail = (
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="font-mono text-[10.5px] text-rose-300 hover:text-rose-200 max-w-[260px] truncate text-right"
        title={source.error || 'Failed'}
      >
        {source.error || 'Failed'}
      </button>
    );
  } else if (statusKey === 'pending') {
    rightDetail = (
      <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-600">queued</span>
    );
  } else if (statusKey === 'disabled') {
    rightDetail = (
      <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-700">off</span>
    );
  }

  return (
    <div
      ref={rowRef}
      className={`group relative rounded-md border transition-colors ${
        statusKey === 'refreshing'
          ? 'border-cyan-500/25 bg-cyan-500/[0.04]'
          : statusKey === 'failed'
          ? 'border-rose-500/25 bg-rose-500/[0.03] hover:bg-rose-500/[0.05]'
          : statusKey === 'complete'
          ? 'border-slate-800/70 bg-slate-900/30 hover:bg-slate-900/50'
          : statusKey === 'disabled'
          ? 'border-slate-800/40 bg-slate-900/10 opacity-50'
          : 'border-slate-800/60 bg-slate-900/20 hover:bg-slate-900/40'
      } ${cfg.borderAccent} overflow-hidden`}
    >
      <div className="flex items-center gap-3 px-3 h-16">
        <StatusTile statusKey={statusKey} />

        {/* Middle: name + secondary line */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13.5px] font-medium text-slate-100 truncate">{source.name}</span>
            {source.verified === false && source.enabled !== false && (
              <span className="inline-flex items-center h-4 px-1 rounded bg-amber-500/10 ring-1 ring-amber-400/30 text-amber-300 font-mono text-[8.5px] uppercase tracking-[0.16em]">
                Unverified
              </span>
            )}
          </div>
          <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-slate-500 truncate mt-0.5">
            {domain || <span className="text-slate-700">no host</span>}
          </div>
        </div>

        {/* Right: counts + chip */}
        <div className="flex items-center gap-3 flex-shrink-0">
          <div className="text-right">{rightDetail}</div>
          <StatusChip statusKey={statusKey} />
          {statusKey === 'failed' && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="text-slate-600 hover:text-slate-300 transition-colors"
              title={expanded ? 'Collapse' : 'Show full error'}
            >
              <Icon.chevronDown
                cls={`w-3.5 h-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`}
              />
            </button>
          )}
        </div>

      </div>

      {/* The full error of a failed row, under it */}
      {expanded && statusKey === 'failed' && source.error && (
        <div className="px-3 py-2 bg-rose-950/60 border-t border-rose-500/30 text-[11px] text-rose-200 font-mono break-words whitespace-pre-wrap">
          {source.error}
        </div>
      )}
    </div>
  );
};

export default SourceRow;
