import React from 'react';
import { formatTime, formatDate } from './format';

/**
 * The guide of the matched channel: what is on now, then the rest.
 */
const EpgProgramDisplay = ({ epgData, compactMode, currentProgram }) => {
    if (!epgData || !epgData.channel) return null;

    const { channel, programs } = epgData;
    // Backend tells us which precedence tier produced the
    // displayed EPG (post-035): 'explicit' | 'bundled' | 'public'
    // | null. Surface as a small badge so the user knows whether
    // they're looking at their own confirmed match, the
    // provider's bundled feed, or a public source — and whether
    // they should bother overriding.
    const matchSourceBadge = (() => {
        const ms = epgData.matchSource;
        if (!ms) return null;
        const meta = {
            explicit: { label: 'YOUR MATCH', cls: 'bg-emerald-500/15 ring-emerald-400/30 text-emerald-200' },
            bundled:  { label: 'PROVIDER',   cls: 'bg-cyan-500/15 ring-cyan-400/30 text-cyan-200' },
            public:   { label: 'PUBLIC',     cls: 'bg-slate-700/40 ring-slate-600/40 text-slate-300' }
        }[ms];
        if (!meta) return null;
        return (
            <span
                className={`inline-flex h-5 items-center rounded px-1.5 ring-1 font-mono text-[9.5px] uppercase tracking-[0.18em] ${meta.cls}`}
                title={
                    ms === 'explicit' ? 'EPG from your manual match'
                        : ms === 'bundled' ? 'EPG from the IPTV provider\'s own xmltv feed (auto-matched via tvg-id)'
                        : 'EPG from a public source (auto-matched via tvg-id)'
                }
            >
                {meta.label}
            </span>
        );
    })();

    return (
        <div className={compactMode ? "flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40" : "mt-6 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40"}>
            <div className="flex flex-shrink-0 items-center border-b border-slate-800 bg-slate-900/60 p-4">
                {matchSourceBadge && <span className="mr-3 flex-shrink-0">{matchSourceBadge}</span>}
                {channel.icon && (
                    <img
                        src={channel.icon}
                        alt={channel.name}
                        className="mr-3 h-8 w-8 object-contain"
                        onError={(e) => { e.target.style.display = 'none' }}
                    />
                )}
                <div>
                    <h3 className="mb-1 font-medium text-slate-100">{channel.name}</h3>
                    <div className="text-xs text-slate-500">
                        Source: {channel.source_name || 'Unknown'} • ID: {channel.id}
                    </div>
                </div>
            </div>

            {currentProgram && (
                <div className="flex-shrink-0 border-b border-emerald-500/30 bg-emerald-500/10 p-4" data-current-program="true">
                    <div className="mb-2 flex justify-between">
                        <h4 className="m-0 font-medium text-emerald-100">
                            {currentProgram.title}
                            <span className="ml-2 inline-block rounded-full bg-emerald-500 px-2 py-0.5 align-middle text-[11px] text-white">
                                ON NOW
                            </span>
                        </h4>
                        <div className="text-sm font-medium text-emerald-200">
                            {formatTime(currentProgram.start)} - {formatTime(currentProgram.stop)}
                        </div>
                    </div>
                    {currentProgram.description && (
                        <div className="text-sm text-emerald-100/90">
                            {currentProgram.description}
                        </div>
                    )}
                </div>
            )}

            {programs && programs.length > 0 ? (
                <div className={compactMode ? "flex-1 overflow-y-auto" : "max-h-[300px] overflow-y-auto"}>
                    {programs.map((program, index) => {
                        const isCurrentProgram = currentProgram && program.id === currentProgram.id;
                        if (isCurrentProgram && currentProgram) {
                            // Skip current program as it's already displayed above
                            return null;
                        }

                        return (
                            <div
                                key={program.id || index}
                                className={`flex border-b border-slate-800/50 p-3 ${index % 2 === 0 ? 'bg-slate-950/40' : 'bg-slate-900/40'}`}
                            >
                                <div className="w-24 flex-shrink-0">
                                    <div className="text-sm font-medium text-slate-300">
                                        {formatTime(program.start)}
                                    </div>
                                    <div className="text-xs text-slate-500">
                                        {formatDate(program.start)}
                                    </div>
                                </div>
                                <div className="flex-1">
                                    <div className="font-normal text-slate-200">
                                        {program.title}
                                    </div>
                                    {program.description && (
                                        <div className="mt-1 line-clamp-2 text-xs text-slate-400">
                                            {program.description}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className="p-6 text-center text-slate-500">
                    No program data available for this channel
                </div>
            )}
        </div>
    );
};

export default EpgProgramDisplay;
