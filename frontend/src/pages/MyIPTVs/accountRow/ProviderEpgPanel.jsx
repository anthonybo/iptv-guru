import React from 'react';
import { formatRelativeTime } from '../utils';

// Provider EPG (bundled) — auto-ingested from the source's
// own xmltv.php (Xtream) or url-tvg header (M3U). See
// backend/services/bundledEpgService.js. Stalker sources skip
// this entirely because MAG portals don't expose a standard
// EPG endpoint.
const ProviderEpgPanel = ({ source, bundledEpgView, isRefreshingBundledEpg, handleRefreshBundledEpg }) => (
  <div className="mt-4 rounded-md border border-slate-800/70 bg-slate-900/40">
    <div className="flex items-center justify-between gap-3 border-b border-slate-800/70 px-3 py-2">
      <div className="flex items-center gap-2 min-w-0">
        <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-slate-500">
          Provider EPG
        </span>
        {(() => {
          const s = bundledEpgView.status;
          const map = {
            ok:      { label: 'OK',       cls: 'bg-emerald-500/15 ring-emerald-400/30 text-emerald-200' },
            pending: { label: 'PENDING',  cls: 'bg-cyan-500/15 ring-cyan-400/30 text-cyan-200' },
            failed:  { label: 'NO EPG',   cls: 'bg-amber-500/15 ring-amber-400/30 text-amber-200' },
            no_url:  { label: 'NO URL',   cls: 'bg-slate-700/40 ring-slate-600/40 text-slate-400' },
          };
          const m = map[s] || { label: 'NEVER', cls: 'bg-slate-700/30 ring-slate-700/40 text-slate-500' };
          return (
            <span className={`inline-flex h-5 items-center rounded px-1.5 ring-1 font-mono text-[9.5px] uppercase tracking-[0.18em] ${m.cls}`}>
              {m.label}
            </span>
          );
        })()}
        {bundledEpgView.channelCount > 0 && (
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500 tabular-nums">
            <span className="text-slate-300">{bundledEpgView.channelCount.toLocaleString()}</span> ch
            <span className="mx-1.5 text-slate-700">·</span>
            <span className="text-slate-300">{bundledEpgView.programCount.toLocaleString()}</span> prog
          </span>
        )}
        {bundledEpgView.lastRefreshed && (
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-600">
            · {formatRelativeTime(bundledEpgView.lastRefreshed)}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={handleRefreshBundledEpg}
        disabled={isRefreshingBundledEpg || bundledEpgView.status === 'pending'}
        className="inline-flex h-7 items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/[0.08] px-2.5 font-mono text-[10px] uppercase tracking-[0.18em] text-cyan-200 transition hover:border-cyan-400/60 hover:bg-cyan-500/[0.14] disabled:cursor-not-allowed disabled:opacity-50"
        title="Re-fetch the provider's bundled EPG. Usually runs automatically after each channel refresh."
      >
        {isRefreshingBundledEpg ? (
          <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" className="opacity-20" />
            <path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        ) : (
          <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 1015.5-6.36M21 5v5h-5" />
          </svg>
        )}
        Refresh EPG
      </button>
    </div>
    <div className="px-3 py-2 text-[11px]">
      {bundledEpgView.url ? (
        <div className="truncate font-mono text-slate-500" title={bundledEpgView.url}>
          {bundledEpgView.url.replace(/(password=)[^&]*/i, '$1•••')}
        </div>
      ) : (
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-600">
          No EPG URL discovered yet
        </div>
      )}
      {bundledEpgView.status === 'failed' && bundledEpgView.error && (
        <div className="mt-1.5 break-words rounded border border-amber-500/30 bg-amber-500/[0.06] px-2 py-1 font-mono text-[10.5px] text-amber-200">
          <span className="text-amber-300/80">Channels are fine — only the provider's bundled EPG is unavailable:</span> {bundledEpgView.error}
        </div>
      )}
      {bundledEpgView.status === 'no_url' && (
        <div className="mt-1.5 font-mono text-[10px] text-slate-500">
          {source.type === 'm3u'
            ? "Provider's playlist has no `url-tvg`/`x-tvg-url` header. EPG must come from a public source."
            : "Provider credentials don't expose a /xmltv.php endpoint."}
        </div>
      )}
    </div>
  </div>
);

export default ProviderEpgPanel;
