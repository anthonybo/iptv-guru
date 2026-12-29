import React from 'react';
import { Icon } from './sourceStatus';

// ─── Status strip variants ────────────────────────────────────────────
const StatusStrip = ({ status, displaySourceName, liveCounts, progressInfo, error, fallbackDetail }) => {
  if (status === 'complete' && !error) {
    return (
      <div className="flex items-center gap-3 h-12 px-3 rounded-md bg-emerald-500/[0.06] ring-1 ring-emerald-500/25">
        <div className="w-7 h-7 rounded-md bg-emerald-500/15 ring-1 ring-emerald-400/40 flex items-center justify-center">
          {Icon.check('w-4 h-4 text-emerald-300')}
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-emerald-300/80">
            Refresh complete
          </div>
          <div className="text-[12.5px] text-emerald-100 truncate">All sources processed</div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center gap-3 h-12 px-3 rounded-md bg-rose-500/[0.06] ring-1 ring-rose-500/30">
        <div className="w-7 h-7 rounded-md bg-rose-500/15 ring-1 ring-rose-400/40 flex items-center justify-center">
          {Icon.x('w-4 h-4 text-rose-300')}
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-rose-300/80">
            Refresh failed
          </div>
          <div className="text-[12.5px] text-rose-200 truncate">{error}</div>
        </div>
      </div>
    );
  }

  if (status === 'polling') {
    return (
      <div className="flex items-center gap-3 h-12 px-3 rounded-md bg-amber-500/[0.05] ring-1 ring-amber-500/25">
        <div className="w-7 h-7 rounded-md bg-amber-500/15 ring-1 ring-amber-400/40 flex items-center justify-center">
          <span
            className="w-1.5 h-1.5 rounded-full bg-amber-300"
            style={{ animation: 'pulse 1.8s ease-in-out infinite' }}
          />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-amber-300/80">
            Awaiting backend
          </div>
          <div className="text-[12.5px] text-amber-100 truncate">
            Parser still running — backend hasn't streamed completion yet
          </div>
        </div>
      </div>
    );
  }

  if (status === 'starting') {
    return (
      <div className="flex items-center gap-3 h-12 px-3 rounded-md bg-slate-800/40 ring-1 ring-slate-700/60">
        <div className="w-7 h-7 rounded-md bg-slate-700/40 ring-1 ring-slate-600/40 flex items-center justify-center">
          {Icon.spinner('w-4 h-4 text-slate-300 animate-spin')}
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-400">
            Initialising
          </div>
          <div className="text-[12.5px] text-slate-200 truncate">
            Resolving configured sources…
          </div>
        </div>
      </div>
    );
  }

  // Default: refreshing — the most common state, with live counts.
  let detail = null;
  if (liveCounts?.phase === 'parsing') {
    detail = (
      <>
        <span className="text-cyan-200 font-mono tabular-nums text-[11.5px]">{liveCounts.channels}</span>
        <span className="text-slate-500 ml-1 text-[10px] uppercase tracking-[0.14em]">ch</span>
        <span className="text-slate-700 mx-2">·</span>
        <span className="text-cyan-200 font-mono tabular-nums text-[11.5px]">{liveCounts.programs}</span>
        <span className="text-slate-500 ml-1 text-[10px] uppercase tracking-[0.14em]">prog</span>
      </>
    );
  } else if (liveCounts?.phase === 'downloading') {
    detail = (
      <>
        <span className="text-cyan-200 font-mono tabular-nums text-[11.5px]">{liveCounts.mb}</span>
        <span className="text-slate-500 ml-1 text-[10px] uppercase tracking-[0.14em]">MB downloaded</span>
      </>
    );
  } else if (liveCounts?.phase === 'inserting') {
    detail = (
      <>
        <span className="text-slate-500 text-[10px] uppercase tracking-[0.14em] mr-1.5">inserting</span>
        <span className="text-cyan-200 font-mono tabular-nums text-[11.5px]">{liveCounts.channels}</span>
        <span className="text-slate-500 ml-1 text-[10px] uppercase tracking-[0.14em]">channels</span>
      </>
    );
  } else if (progressInfo) {
    detail = <span className="text-cyan-200 font-mono text-[11.5px]">{progressInfo}</span>;
  }

  return (
    <div className="flex items-center gap-3 h-12 px-3 rounded-md bg-cyan-500/[0.04] ring-1 ring-cyan-500/25 relative overflow-hidden">
      {/* Subtle animated pulse strip on the left edge to confirm liveness */}
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-[2px] bg-cyan-400/70"
        style={{ animation: 'pulse 1.6s ease-in-out infinite' }}
      />
      <div className="w-7 h-7 rounded-md bg-cyan-500/15 ring-1 ring-cyan-400/40 flex items-center justify-center">
        {Icon.spinner('w-4 h-4 text-cyan-300 animate-spin')}
      </div>
      <div className="flex-1 min-w-0">
        <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-cyan-300/80 truncate">
          {liveCounts?.phase === 'downloading'
            ? 'Downloading'
            : liveCounts?.phase === 'inserting'
            ? 'Inserting channels'
            : liveCounts?.phase === 'parsing'
            ? 'Parsing XMLTV'
            : 'Working'}
        </div>
        <div className="text-[12.5px] text-cyan-100 truncate">
          {displaySourceName || fallbackDetail || 'Processing source…'}
        </div>
      </div>
      {detail && <div className="flex-shrink-0">{detail}</div>}
    </div>
  );
};

export default StatusStrip;
