import React from 'react';
import { formatTime } from './format';

/**
 * One search result, with its strength shown as one to three bars.
 */
const SearchResultRow = ({ index, result, handleMatch }) => {
    const isBest = index === 0;
    const channelName = result.channelName || result.name || result.channelId || 'Unknown';
    const channelId = result.channelId || result.id || '';
    const score = typeof result.score === 'number' ? result.score : 0;
    // Confidence tier: ≥170 = full (3 bars), 130-169 = strong (2), <130 = weak (1)
    const tier = score >= 170 ? 3 : score >= 130 ? 2 : 1;
    // Monogram fallback when no channel logo URL — first 2 alphanumeric chars
    const monogramSrc = String(channelName).replace(/[^A-Za-z0-9]/g, '');
    const monogram = (monogramSrc.slice(0, 2) || '??').toUpperCase();
    // Truncate long EPG ids (Schedules Direct ids can be 40+ chars)
    const idDisplay = channelId.length > 26 ? channelId.slice(0, 24) + '…' : channelId;
    const program = result.currentProgram;
    const programTitle = (program && program.title) || result.title || null;

    return (
        <li>
            <button
                type="button"
                onClick={() => handleMatch(result)}
                className={`group relative flex w-full items-center gap-3 px-3 text-left transition ${
                    isBest
                        ? 'bg-emerald-500/[0.04] py-3 hover:bg-emerald-500/[0.08]'
                        : 'py-2.5 hover:bg-slate-900/60'
                }`}
            >
                {/* Accent left border — emerald for best, cyan on hover for others */}
                <span
                    aria-hidden
                    className={`absolute inset-y-0 left-0 transition-opacity ${
                        isBest
                            ? 'w-[3px] bg-emerald-400/80 opacity-100'
                            : 'w-[2px] bg-cyan-400/70 opacity-0 group-hover:opacity-80'
                    }`}
                />

                {/* Logo tile (or 2-letter monogram fallback) */}
                <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-md bg-slate-900/70 ring-1 ring-slate-800/80">
                    {result.icon ? (
                        <img
                            src={result.icon}
                            alt=""
                            className="h-full w-full object-contain"
                            onError={(e) => {
                                e.currentTarget.style.display = 'none';
                                const fb = e.currentTarget.nextElementSibling;
                                if (fb) fb.style.display = '';
                            }}
                        />
                    ) : null}
                    <span
                        className="font-mono text-[11px] uppercase tracking-[0.08em] text-slate-500"
                        style={result.icon ? { display: 'none' } : undefined}
                    >
                        {monogram}
                    </span>
                </div>

                {/* Middle column: name, source/id/prog, optional now-playing */}
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <span className="truncate text-[13.5px] font-medium text-slate-100">
                            {channelName}
                        </span>
                        {isBest && (
                            <span className="inline-flex h-4 flex-shrink-0 items-center rounded bg-emerald-500/15 px-1 font-mono text-[8.5px] uppercase tracking-[0.20em] text-emerald-200 ring-1 ring-emerald-400/30">
                                Best Match
                            </span>
                        )}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500">
                        <span className="text-slate-400">{result.source_name || 'Source'}</span>
                        {channelId && (
                            <>
                                <span className="mx-1.5 text-slate-700">·</span>
                                <span className="text-slate-600">ID</span>{' '}
                                <span className="text-slate-500">{idDisplay}</span>
                            </>
                        )}
                        {typeof result.programCount === 'number' && result.programCount > 0 && (
                            <>
                                <span className="mx-1.5 text-slate-700">·</span>
                                <span className="tabular-nums text-slate-400">{result.programCount}</span>{' '}
                                <span className="text-slate-600">prog</span>
                            </>
                        )}
                    </div>
                    {programTitle && (
                        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11.5px]">
                            <svg className="h-3 w-3 flex-shrink-0 text-emerald-400/80" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M8 5v14l11-7L8 5z" />
                            </svg>
                            <span className="truncate text-slate-300">{programTitle}</span>
                            {program && program.start && program.stop && (
                                <span className="flex-shrink-0 font-mono text-[9.5px] uppercase tracking-[0.16em] tabular-nums text-slate-600">
                                    {formatTime(program.start)}–{formatTime(program.stop)}
                                </span>
                            )}
                        </div>
                    )}
                </div>

                {/* Confidence meter — three vertical bars, signal-strength style.
                    Reads at-a-glance whether the backend rated this a strong match. */}
                <div className="flex h-6 flex-shrink-0 items-end gap-[2px]" title={`Match strength ${tier}/3 (score ${score})`}>
                    {[1, 2, 3].map((bar) => {
                        const filled = bar <= tier;
                        const heightClass = bar === 1 ? 'h-2' : bar === 2 ? 'h-4' : 'h-6';
                        let colorClass;
                        if (!filled) {
                            colorClass = 'bg-slate-800';
                        } else if (isBest) {
                            colorClass = 'bg-emerald-400';
                        } else if (tier >= 2) {
                            colorClass = 'bg-cyan-400';
                        } else {
                            colorClass = 'bg-slate-500';
                        }
                        return <span key={bar} className={`w-[3px] rounded-sm ${heightClass} ${colorClass}`} />;
                    })}
                </div>

                {/* Primary action chip — emerald on best, cyan-on-hover for others */}
                <span
                    className={`flex-shrink-0 inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[10px] uppercase tracking-[0.18em] transition ${
                        isBest
                            ? 'border-emerald-500/40 bg-emerald-500/[0.08] text-emerald-200 group-hover:border-emerald-400/70 group-hover:bg-emerald-500/[0.18]'
                            : 'border-slate-700/80 bg-slate-900/50 text-slate-300 group-hover:border-cyan-500/50 group-hover:bg-cyan-500/[0.08] group-hover:text-cyan-200'
                    }`}
                >
                    <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12l5 5L20 7" />
                    </svg>
                    Use
                </span>
            </button>
        </li>
    );
};

export default SearchResultRow;
