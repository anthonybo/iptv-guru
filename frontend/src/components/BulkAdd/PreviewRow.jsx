import React from 'react';
import { accountKey } from '../../hooks/useAccountCheck';
import { formatExpDate, typeRailClass } from './bulkAddHelpers';
import { AccountCheckLine } from './AccountCheckLine';

// One parsed account in the preview list: select toggle, New / Already added, check result.
export const renderPreviewRow = (entry, i, { accountCheck, toggleEntry, handleRemove }) => {
  const { alreadyExists, selected, existingSource, type } = entry;
  const expDate = alreadyExists ? formatExpDate(existingSource?.exp_date) : null;
  const channelCount = alreadyExists ? (existingSource?.channel_count || 0) : 0;

  return (
    <div
      key={`${type}-${i}`}
      role="button"
      tabIndex={0}
      onClick={() => toggleEntry(i)}
      onKeyDown={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          toggleEntry(i);
        }
      }}
      className={`relative flex items-stretch gap-0 rounded-lg border transition-colors duration-150 cursor-pointer select-none overflow-hidden group ${
        selected
          ? 'border-slate-700 bg-slate-900/60 hover:border-slate-600'
          : alreadyExists
            ? 'border-slate-800/70 bg-slate-900/30 opacity-70 hover:opacity-90 hover:border-amber-500/30'
            : 'border-slate-800/70 bg-slate-900/30 opacity-60 hover:opacity-90 hover:border-slate-700'
      }`}
    >
      <span className={`w-1 shrink-0 transition-colors duration-150 ${typeRailClass(type, selected)}`} />

      <div className="flex items-center gap-3 flex-1 min-w-0 px-4 py-3">
        <span
          aria-hidden
          className={`shrink-0 flex items-center justify-center w-5 h-5 rounded-md border transition-all duration-150 ${
            selected
              ? 'bg-blue-500 border-blue-400 shadow-[0_0_0_3px_rgba(59,130,246,0.15)]'
              : 'bg-slate-900 border-slate-600 group-hover:border-slate-400'
          }`}
        >
          {selected && (
            <svg className="w-3 h-3 text-white" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="3">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 10.5l3.5 3.5L15 7" />
            </svg>
          )}
        </span>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <span className={`text-xs font-semibold tracking-[0.12em] uppercase ${
              type === 'xtream' ? 'text-blue-300/80' : 'text-purple-300/80'
            }`}>
              {type === 'xtream' ? 'Xtream' : 'Stalker'}
            </span>
            <span className="text-slate-100 text-sm font-semibold truncate">
              {type === 'xtream' ? entry.username : entry.mac}
            </span>
          </div>
          <div className="text-xs text-slate-400 truncate font-mono">{entry.server}</div>
        </div>

        <div className="shrink-0 flex flex-col items-end gap-0.5 text-right">
          {alreadyExists ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase text-amber-300">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                Already added
              </span>
              <span className="text-[11px] text-slate-500">
                {channelCount.toLocaleString()} ch
                {expDate ? ` · exp ${expDate}` : ''}
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase text-emerald-300/90">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              New
            </span>
          )}
          <AccountCheckLine r={accountCheck.results[accountKey(entry)]} />
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleRemove(i);
          }}
          className="shrink-0 -mr-1 p-1.5 rounded-md text-slate-500 hover:text-red-400 hover:bg-slate-800/80 transition-colors opacity-0 touch-show group-hover:opacity-100 focus:opacity-100"
          title="Remove from list"
          aria-label="Remove from list"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
};
