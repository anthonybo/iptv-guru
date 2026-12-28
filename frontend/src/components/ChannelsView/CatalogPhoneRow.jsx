import React from 'react';
import { parseChannelName } from '../../utils/channelName';
import { copyKey } from './hooks/useCatalog';

/**
 * Channels on a phone (2026-11-28): the 1,300px table showed only the name at 390px, with
 * the account, feed and Play off to the right. One row per copy instead: the name, where it
 * comes from, its feed state, and Play within thumb reach. Selection stays (the checkbox).
 */
const CatalogPhoneRow = React.memo(function CatalogPhoneRow({ row, checked, testing, busy, onToggle, onTest, onPlay, Logo, Feed }) {
  const n = parseChannelName(row.name);
  const tested = row.feedStatus === 'ok' || row.feedStatus === 'slow';
  const meta = [row.host || row.sourceName, `#${row.sourceId}`, row.groupTitle].filter(Boolean).join(' · ');
  return (
    <li className={`flex items-center gap-3 border-b border-slate-800/70 px-4 py-2.5 ${checked ? 'bg-cyan-500/[0.05]' : ''}`}>
      <input type="checkbox" checked={checked} onChange={() => onToggle(copyKey(row))} aria-label={`Select ${n.name} on ${row.sourceName}`} className="h-4 w-4 shrink-0 accent-cyan-400" />
      <Logo src={row.logo || n.logo} name={n.name} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[15px] font-semibold text-slate-100">{n.name}</span>
          {n.quality && <span className="shrink-0 rounded bg-slate-800 px-1.5 py-px font-mono text-[11px] text-slate-300">{n.quality}</span>}
        </div>
        <div className="truncate text-[12.5px] text-slate-400">{meta}</div>
        <div className="mt-0.5"><Feed row={row} testing={testing} /></div>
      </div>
      {tested ? (
        <button type="button" onClick={() => onPlay(row)} aria-label={`Play ${n.name}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/35 active:bg-emerald-500/25">
          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden><path d="M8 5v14l11-7z" /></svg>
        </button>
      ) : (
        <div className="flex shrink-0 gap-1.5">
          <button type="button" onClick={() => onTest(row)} disabled={busy} className="h-11 rounded-full px-3.5 text-[13px] font-semibold text-slate-200 ring-1 ring-slate-700 disabled:opacity-40">Test</button>
          <button type="button" onClick={() => onPlay(row)} aria-label={`Play ${n.name}`} className="flex h-11 w-11 items-center justify-center rounded-full text-slate-200 ring-1 ring-slate-700">
            <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24" aria-hidden><path d="M8 5v14l11-7z" /></svg>
          </button>
        </div>
      )}
    </li>
  );
});

export default CatalogPhoneRow;
