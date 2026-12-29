import React from 'react';

/* ────────── Event Row ─────────────────────────────────────────────── */

const TYPE_THEME = {
  fire:       { rail: 'from-rose-400 to-red-500',    glyph: '🔥', ring: 'ring-rose-500/35',  label: 'FIRE' },
  chase:      { rail: 'from-amber-400 to-orange-500', glyph: '🚓', ring: 'ring-amber-500/35', label: 'CHASE' },
  weather:    { rail: 'from-sky-400 to-blue-500',     glyph: '🌪', ring: 'ring-sky-500/35',   label: 'WEATHER' },
  disaster:   { rail: 'from-rose-500 to-orange-600',  glyph: '⚠', ring: 'ring-rose-500/35',  label: 'DISASTER' },
  protest:    { rail: 'from-violet-400 to-fuchsia-500',glyph: '✊', ring: 'ring-violet-500/35',label: 'PROTEST' },
  breaking:   { rail: 'from-cyan-400 to-sky-500',     glyph: '📢', ring: 'ring-cyan-500/35',  label: 'BREAKING' },
  sport:      { rail: 'from-emerald-400 to-green-500',glyph: '🏆', ring: 'ring-emerald-500/35',label: 'SPORT' },
  politics:   { rail: 'from-indigo-400 to-violet-500',glyph: '🏛', ring: 'ring-indigo-500/35',label: 'POLITICS' },
  other:      { rail: 'from-slate-400 to-slate-500',  glyph: '•',  ring: 'ring-slate-500/35', label: 'OTHER' }
};

const EventRow = ({ event, idx, isExpanded, onToggleExpand, onPickChannel, pickingKey }) => {
  const theme = TYPE_THEME[event.type] || TYPE_THEME.other;
  const channels = event.channels || [];
  const hasChannels = channels.length > 0;
  const confTone =
    event.confidence === 'high'   ? 'text-emerald-300'
  : event.confidence === 'medium' ? 'text-amber-300'
  :                                 'text-slate-500';

  return (
    <li>
      <div className="relative flex items-stretch gap-2 rounded-lg overflow-hidden bg-slate-900/40 ring-1 ring-slate-800/60 hover:ring-slate-700/80 transition">
        {/* Left rail — type color */}
        <span className={`relative w-[3px] flex-shrink-0 self-stretch bg-gradient-to-b ${theme.rail}`} />

        {/* Body */}
        <div className="flex-1 min-w-0 py-2 pr-2">
          {/* Title row */}
          <div className="flex items-start gap-2">
            <span className="text-[14px] leading-none flex-shrink-0 mt-0.5">{theme.glyph}</span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[12px] font-semibold text-slate-100 leading-tight">
                  {event.title}
                </span>
                <span className={`flex-shrink-0 inline-flex items-center px-1 py-px rounded-sm font-mono text-[8.5px] tracking-[0.12em] ring-1 ${theme.ring} text-slate-200 bg-white/[0.04]`}>
                  {theme.label}
                </span>
                <span className={`flex-shrink-0 font-mono text-[8.5px] tracking-[0.12em] uppercase ${confTone}`} title={`Confidence: ${event.confidence}`}>
                  · {event.confidence}
                </span>
                {event.grounded && (
                  <span
                    title="Surfaced by AI web search (Gemini grounding) — live web sources, not the Reddit/GDELT feed"
                    className="flex-shrink-0 inline-flex items-center px-1 py-px rounded-sm font-mono text-[8.5px] tracking-[0.12em] ring-1 ring-cyan-500/40 text-cyan-300 bg-cyan-500/[0.10]"
                  >
                    ✦ AI
                  </span>
                )}
              </div>
              {event.location && (
                <div className="mt-0.5 text-[10px] text-slate-500 font-mono">
                  {event.location}
                </div>
              )}
              {event.summary && (
                <div className="mt-1 text-[11px] text-slate-400 leading-snug line-clamp-2">
                  {event.summary}
                </div>
              )}
            </div>
          </div>

          {/* Hint chips — every hint is clickable. If the resolver
              matched the hint to a catalog channel, clicking plays
              that exact channel (chip shows catalog name). If no match
              was found, clicking falls back to a brand-search for the
              hint (chip shows the hint name with a `?` badge). This
              ensures the user can always act on every hint, even when
              their catalog doesn't carry that brand. */}
          <div className="mt-2 flex flex-wrap gap-1">
            {(event.channel_hints || []).map((hint, hi) => {
              // Match this hint to a resolved channel if possible.
              const channel = channels.find((c) => c.matched_hint === hint);
              const key = `${event.title}::${hint}`;
              const isPicking = pickingKey === key;

              const handleClick = () => {
                if (channel) {
                  onPickChannel(event, channel);
                } else {
                  // No catalog match — fall through with the hint as a
                  // brand-search query. The parent's onPick uses
                  // searchByName which handles brand lookup against any
                  // source.
                  onPickChannel(event, {
                    id: null,
                    sourceId: null,
                    name: hint,
                    sourceName: null,
                    matched_hint: hint
                  });
                }
              };

              return (
                <button
                  key={`${key}-${hi}`}
                  type="button"
                  onClick={handleClick}
                  disabled={isPicking || !!pickingKey}
                  className={`group/chip inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10.5px] font-medium ring-1 transition ${
                    isPicking
                      ? 'bg-cyan-500/15 text-cyan-200 ring-cyan-500/40 cursor-wait'
                      : pickingKey
                      ? 'opacity-40 cursor-not-allowed bg-slate-900/60 ring-slate-800 text-slate-500'
                      : channel
                      ? 'bg-cyan-500/[0.08] ring-cyan-500/30 text-cyan-100 hover:bg-cyan-500/20 hover:ring-cyan-400/50'
                      : 'bg-slate-900/60 ring-slate-700/60 text-slate-300 hover:bg-slate-800/80 hover:ring-slate-600/80 hover:text-slate-100'
                  }`}
                  title={channel
                    ? `Play ${channel.name} (matched "${hint}")`
                    : `Search "${hint}" — not in your catalog yet`}
                >
                  <svg viewBox="0 0 24 24" className="w-2.5 h-2.5 opacity-70 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5}>
                    <polygon points="6 4 20 12 6 20 6 4" fill="currentColor" />
                  </svg>
                  <span className="truncate max-w-[160px]">{channel ? channel.name : hint}</span>
                  {!channel && (
                    <span className="font-mono text-[8px] text-slate-500 leading-none ml-0.5" title="No catalog match — click to search">
                      ?
                    </span>
                  )}
                </button>
              );
            })}
            {(event.channel_hints || []).length === 0 && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-mono text-slate-600 bg-slate-900/40 ring-1 ring-slate-800/60">
                no channel hints
              </span>
            )}
            {event.sources?.length > 0 && (
              <button
                type="button"
                onClick={onToggleExpand}
                className="ml-auto text-[9px] font-mono uppercase tracking-[0.14em] text-slate-600 hover:text-slate-300 transition px-1"
                title="Show sources"
              >
                {isExpanded ? 'less' : 'why?'}
              </button>
            )}
          </div>

          {/* Expanded: source links + full hint list */}
          {isExpanded && (
            <div className="mt-2 pt-2 border-t border-slate-800/60 space-y-1.5">
              {event.channel_hints?.length > 0 && (
                <div className="text-[10px] text-slate-500 font-mono">
                  All hints: {event.channel_hints.join(' · ')}
                </div>
              )}
              {Array.isArray(event.sources) && event.sources.length > 0 && (
                <div className="space-y-0.5">
                  <div className="text-[9px] font-mono uppercase tracking-[0.14em] text-slate-600">Sources</div>
                  {event.sources.slice(0, 3).map((url, i) => (
                    <a
                      key={i}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-[10.5px] text-slate-400 hover:text-cyan-200 underline-offset-2 hover:underline truncate"
                    >
                      ↗ {url.replace(/^https?:\/\//, '')}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </li>
  );
};

export default EventRow;
