import React from 'react';
import { Icon } from './sourceStatus';
import { formatInt, formatCompact } from './messages';

/**
 * The refresh window shrunk to a small dock in the corner.
 */
const RefreshDock = ({
  status, error, toggleMinimize, showElapsed, elapsedStr, ratioNum, ratioDen, ratioPct, summary,
  displaySourceName
}) => {
  const allDone = status === 'complete' && !error;
  return (
    <div
      onClick={toggleMinimize}
      role="button"
      tabIndex={0}
      className="fixed bottom-6 right-6 z-50 w-[340px] bg-slate-950/95 backdrop-blur border border-slate-800/80 ring-1 ring-slate-800/60 rounded-lg shadow-2xl cursor-pointer hover:border-cyan-500/40 hover:ring-cyan-500/20 transition-colors group"
    >
      <div className="px-3 py-2.5 flex items-center gap-3">
        {/* Status dot */}
        <div
          className={`w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 ${
            allDone
              ? 'bg-emerald-500/15 ring-1 ring-emerald-400/40'
              : error
              ? 'bg-rose-500/15 ring-1 ring-rose-400/40'
              : 'bg-cyan-500/15 ring-1 ring-cyan-400/40'
          }`}
        >
          {allDone
            ? Icon.check('w-3.5 h-3.5 text-emerald-300')
            : error
            ? Icon.x('w-3.5 h-3.5 text-rose-300')
            : Icon.spinner('w-3.5 h-3.5 text-cyan-300 animate-spin')}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-400">
              EPG Refresh
            </span>
            <span className="flex items-center gap-2 font-mono tabular-nums text-[10.5px]">
              {showElapsed && (
                <span className={allDone ? 'text-emerald-300' : 'text-slate-400'}>{elapsedStr}</span>
              )}
              <span className="text-cyan-200">
                {ratioNum} / {ratioDen}
              </span>
            </span>
          </div>
          {/* Progress bar */}
          <div className="mt-1.5 h-1 rounded-full bg-slate-800/80 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ease-out ${
                allDone ? 'bg-emerald-400/80' : error ? 'bg-rose-400/80' : 'bg-cyan-400/80'
              }`}
              style={{ width: `${ratioPct}%` }}
            />
          </div>
          {/* Live detail line */}
          <div className="mt-1 text-[10.5px] text-slate-400 truncate">
            {allDone
              ? `${formatInt(summary.complete)} sources · ${formatCompact(summary.totalChannels)} channels`
              : error
              ? <span className="text-rose-300">{error}</span>
              : displaySourceName
              ? <>
                  <span className="text-slate-500">on </span>
                  <span className="text-slate-200">{displaySourceName}</span>
                </>
              : 'Working…'}
          </div>
        </div>

        {/* Expand affordance */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleMinimize();
          }}
          className="flex-shrink-0 w-7 h-7 rounded-md text-slate-500 hover:text-slate-200 hover:bg-slate-800/60 transition-colors flex items-center justify-center"
          title="Expand"
        >
          {Icon.expand('w-3.5 h-3.5')}
        </button>
      </div>
    </div>
  );
};

export default RefreshDock;
