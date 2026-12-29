import React from 'react';
import { credLabel, hostOf, railFor, typeLabel } from './pickerHelpers';

/** One channel on one account — shared between the Results and Favorites tabs. */
export default function PickerRow({
  c, pickingId, currentChannelId, currentSourceId, isFavorite, pendingFavKey, testResults, testingKey,
  onTestChannel, onToggleFavorite, handlePick, handleTest, handleHeart
}) {
  const key = `${c.sourceId}::${c.id}`;
  const isPicking = pickingId === key;
  const isCurrent =
    currentChannelId &&
    currentSourceId &&
    c.id === currentChannelId &&
    c.sourceId === currentSourceId;
  const cred = credLabel(c);
  const host = hostOf(c.sourceUrl);
  const otherDisabled = pickingId && !isPicking;
  const favored = isFavorite(c.sourceId, c.id);
  const heartPending = pendingFavKey === key;
  const test = testResults[key];
  const testing = testingKey === key;

  return (
    <li>
      <button
        onClick={() => handlePick(c)}
        disabled={isPicking || isCurrent || otherDisabled}
        className={`group/row relative w-full text-left flex items-stretch gap-3 rounded-xl overflow-hidden transition ${
          isCurrent
            ? 'bg-emerald-500/[0.07] ring-1 ring-emerald-500/30 cursor-default'
            : isPicking
            ? 'bg-cyan-500/[0.07] ring-1 ring-cyan-500/40 cursor-wait'
            : otherDisabled
            ? 'opacity-40 cursor-not-allowed'
            : 'bg-slate-900/40 hover:bg-slate-800/70 ring-1 ring-transparent hover:ring-slate-700/70 hover:translate-x-[1px]'
        }`}
      >
        {/* Left-edge rail — source type, active state, pick spinner. */}
        <span
          className={`relative w-[3px] flex-shrink-0 self-stretch bg-gradient-to-b ${
            isCurrent
              ? 'from-emerald-300 to-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]'
              : isPicking
              ? 'from-cyan-300 to-cyan-500 shadow-[0_0_8px_rgba(34,211,238,0.5)]'
              : `${railFor(c.sourceType)} opacity-60 group-hover/row:opacity-100 group-hover/row:shadow-[0_0_8px_rgba(148,163,184,0.3)]`
          } transition`}
        >
          {isCurrent && (
            <span className="absolute -top-0.5 -left-0.5 -right-0.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
          )}
        </span>

        {/* Content */}
        <div className="flex-1 min-w-0 flex items-center gap-3 pr-3 py-2.5">
          <div className="relative flex-shrink-0 w-9 h-9 rounded-lg overflow-hidden bg-slate-800 ring-1 ring-slate-700/60">
            {c.logo ? (
              <img
                src={c.logo}
                alt=""
                className="w-full h-full object-contain"
                onError={(e) => { e.target.style.display = 'none'; }}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-slate-600">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.75 17 9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2Z" />
                </svg>
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/5" />
          </div>

          <div className="min-w-0 flex-1">
            {/* Line 1 — name + on-air chip + credential. */}
            <div className="flex items-baseline gap-3">
              <span className="text-[14px] font-semibold text-slate-100 truncate flex-shrink min-w-0">
                {c.name}
              </span>
              {isCurrent && (
                <span className="flex-shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-bold uppercase tracking-[0.14em] text-emerald-300 bg-emerald-500/15 border border-emerald-500/25">
                  <span className="w-1 h-1 rounded-full bg-emerald-400" />
                  On air
                </span>
              )}
              <div className="flex-1" />
              {cred && (
                <span
                  className={`flex-shrink-0 font-mono text-[11px] truncate max-w-[42%] tracking-tight ${
                    cred.kind === 'mac' ? 'text-violet-300' : 'text-cyan-300'
                  }`}
                  title={cred.text}
                >
                  {cred.kind === 'mac' ? cred.text : `@${cred.text}`}
                </span>
              )}
            </div>

            {/* Line 2 — type, source, host, category. */}
            <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 min-w-0">
              <span
                className={`flex-shrink-0 uppercase tracking-[0.14em] text-[9px] font-bold ${
                  c.sourceType === 'xtream'  ? 'text-sky-400/80' :
                  c.sourceType === 'stalker' ? 'text-violet-400/80' :
                  c.sourceType === 'm3u'     ? 'text-emerald-400/80' :
                                               'text-slate-500'
                }`}
              >
                {typeLabel(c.sourceType)}
              </span>
              <span className="text-slate-700">·</span>
              <span className="truncate text-slate-400">
                {c.sourceName || `Source ${c.sourceId}`}
              </span>
              {host && (
                <>
                  <span className="text-slate-700">·</span>
                  <span className="font-mono text-[10px] text-slate-500 truncate">
                    {host}
                  </span>
                </>
              )}
              {c.category && (
                <>
                  <span className="text-slate-700 hidden sm:inline">·</span>
                  <span className="hidden sm:inline truncate text-slate-500">
                    {c.category}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Trailing affordance — heart toggle + action. Heart is
              always visible (it's the primary "save this" affordance);
              the picker action is text-only and slides in on hover.
              Rendered as a <span role="button"> rather than a nested
              <button> so we don't get invalid HTML inside the parent
              row button. */}
          <div className="flex-shrink-0 flex items-center gap-2.5">
            {/* Verdict — shown once tested, so several accounts for the
                same channel can be compared before one is committed. */}
            {test && !testing && (
              <span
                title={test.status === 'passed'
                  ? `Working${test.codec ? ` · ${test.codec}` : ''} · ${test.responseTimeMs}ms`
                  : (test.error || 'Failed')}
                className={`flex-shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] ring-1 ${
                  test.status === 'passed'
                    ? 'text-emerald-300 bg-emerald-500/[0.10] ring-emerald-500/30'
                    : 'text-rose-300 bg-rose-500/[0.10] ring-rose-500/30'
                }`}
              >
                {test.status === 'passed' ? (test.resolution || 'OK') : 'DEAD'}
              </span>
            )}

            {onTestChannel && (
              <span
                role="button"
                tabIndex={0}
                aria-label={`Test ${c.name}`}
                title={testing ? 'Testing…' : 'Test this stream before adding it'}
                onClick={(e) => handleTest(e, c)}
                onMouseDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleTest(e, c); }
                }}
                className={`relative flex items-center justify-center w-7 h-7 rounded-md transition ${
                  testing
                    ? 'text-cyan-300 cursor-wait'
                    : 'text-slate-600 hover:text-cyan-300 hover:bg-cyan-500/10 opacity-50 group-hover/row:opacity-100'
                }`}
              >
                {testing ? (
                  <svg className="w-[15px] h-[15px] animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="w-[15px] h-[15px]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12a7 7 0 0114 0" />
                    <path d="M8.5 12a3.5 3.5 0 017 0" />
                    <circle cx="12" cy="18" r="1.4" fill="currentColor" stroke="none" />
                  </svg>
                )}
              </span>
            )}

            {onToggleFavorite && (
              <span
                role="button"
                tabIndex={0}
                aria-label={favored ? 'Remove from favorites' : 'Add to favorites'}
                title={favored ? 'Saved · click to unfavorite' : 'Save to favorites'}
                onClick={(e) => handleHeart(e, c)}
                onMouseDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleHeart(e, c);
                  }
                }}
                className={`relative flex items-center justify-center w-7 h-7 rounded-md transition ${
                  heartPending
                    ? 'cursor-wait'
                    : favored
                    ? 'text-amber-300 hover:text-amber-200 hover:bg-amber-500/10'
                    : 'text-slate-600 hover:text-amber-300 hover:bg-amber-500/10 opacity-50 group-hover/row:opacity-100'
                }`}
              >
                <svg
                  viewBox="0 0 24 24"
                  className={`w-[15px] h-[15px] transition-transform ${favored ? 'scale-100' : 'scale-95'}`}
                  fill={favored ? 'currentColor' : 'none'}
                  stroke="currentColor"
                  strokeWidth={favored ? 0 : 2}
                >
                  <path d="M12 21s-7.5-4.7-9.6-9.4C1.1 8.4 3.4 5 7 5c2 0 3.8 1.1 5 2.7C13.2 6.1 15 5 17 5c3.6 0 5.9 3.4 4.6 6.6C19.5 16.3 12 21 12 21z" />
                </svg>
                {favored && (
                  <span className="pointer-events-none absolute inset-0 rounded-md ring-1 ring-amber-400/30" />
                )}
              </span>
            )}

            {/* Pick affordance */}
            <div className="w-12 flex items-center justify-end">
              {isPicking ? (
                <svg className="w-4 h-4 animate-spin text-cyan-300" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
              ) : isCurrent ? (
                <span className="text-[10px] font-mono text-emerald-400/70 tracking-tighter">
                  live
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 group-hover/row:text-cyan-300 transition">
                  <span className="opacity-0 group-hover/row:opacity-100 transition">Use</span>
                  <svg className="w-3.5 h-3.5 transition group-hover/row:translate-x-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                  </svg>
                </span>
              )}
            </div>
          </div>
        </div>
      </button>
    </li>
  );
}
