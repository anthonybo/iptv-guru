import React, { useState } from 'react';
import { IconTile } from './providerUi';

/**
 * M3UFallback — collapsible footer band. At rest it's a thin slate
 * strip with a "+ Add an M3U fallback" toggle; expanded it shows
 * the URL field + the dropzone in a compact card. M3U is the
 * SECONDARY path on the Xtream tab; demoting it visually reflects
 * that priority.
 */
const M3UFallback = ({ m3uUrl, setM3uUrl, m3uFile, setM3uFile, disabled, Dropzone, hasContent }) => {
  // Auto-open if the user has previously entered an M3U URL or
  // picked a file (so a returning user doesn't have to re-discover
  // the drawer to see what's stored).
  const [open, setOpen] = useState(hasContent);
  return (
    <div className="rounded-md border border-slate-800/80 bg-slate-900/40 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-slate-900/70 transition text-left"
      >
        <svg
          className={`flex-shrink-0 w-3 h-3 text-slate-500 transition ${open ? 'rotate-90' : ''}`}
          fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
        <span className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">
          M3U Fallback
        </span>
        <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-slate-600">
          {hasContent ? '· configured' : '· optional — use a playlist URL or file instead'}
        </span>
        {hasContent && (
          <span className="ml-auto inline-flex h-1.5 w-1.5 rounded-full bg-cyan-400" />
        )}
      </button>
      {open && (
        <div className="px-3 pb-3 pt-1 border-t border-slate-800/60 space-y-2 mv-anim-palette-in">
          <div className="flex items-center gap-2">
            <IconTile icon="globe" color="slate" size="sm" />
            <input
              type="text"
              placeholder="https://example.com/playlist.m3u"
              value={m3uUrl}
              onChange={(e) => setM3uUrl(e.target.value)}
              disabled={disabled}
              className="flex-1 rounded-md border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-[12px] text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/40 focus:outline-none disabled:opacity-50"
            />
          </div>
          <Dropzone onDrop={(acceptedFiles) => setM3uFile(acceptedFiles[0])} disabled={disabled}>
            {({ getRootProps, getInputProps }) => {
              const cls = [
                'flex items-center gap-2.5 px-3 py-2 rounded-md border border-dashed transition',
                disabled
                  ? 'border-slate-800 bg-slate-900/40 cursor-not-allowed opacity-50'
                  : 'border-slate-700 bg-slate-900/40 hover:border-cyan-500/40 hover:bg-slate-900/60 cursor-pointer'
              ].join(' ');
              return (
                <div {...getRootProps({ className: cls })}>
                  <input {...getInputProps()} />
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="w-3.5 h-3.5 text-slate-500 flex-shrink-0">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M7 16a4 4 0 01-.88-7.9 5 5 0 019.55-1.65A4.5 4.5 0 0118 16M12 11v6m0-6l-3 3m3-3l3 3" />
                  </svg>
                  {m3uFile ? (
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-emerald-300">Loaded</span>
                      <span className="font-mono text-[11px] text-slate-300 truncate">{m3uFile.name}</span>
                      <span className="font-mono text-[9.5px] text-slate-600">· click to replace</span>
                    </div>
                  ) : (
                    <span className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-slate-500">
                      Drop M3U file here or click to browse
                    </span>
                  )}
                </div>
              );
            }}
          </Dropzone>
        </div>
      )}
    </div>
  );
};

export default M3UFallback;
