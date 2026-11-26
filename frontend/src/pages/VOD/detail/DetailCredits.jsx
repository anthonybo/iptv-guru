import React from 'react';

// Tiny "external link" arrow appended to the IMDb / Wikipedia /
// YouTube chips. Signals that the anchor opens off-site.
const ArrowOutSvg = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} className="w-2.5 h-2.5 opacity-70">
    <path strokeLinecap="round" strokeLinejoin="round" d="M7 17L17 7M17 7H8M17 7V16" />
  </svg>
);

// Credits — director + cast as person chips with letter
// avatars, modeled on Plex's cast row. The avatar block
// isn't a real photo, just a typographic initial, but it
// gives the chip the right visual weight.
const DetailCredits = ({ row }) => (
  <div className="space-y-2">
    {row.director && (
      <div>
        <div className="font-mono text-[9.5px] uppercase tracking-[0.22em] text-slate-600 mb-1.5">Director</div>
        <span className="inline-flex items-center gap-2 h-7 pl-1 pr-3 rounded-full border border-slate-800 bg-slate-900/60 text-[11.5px] text-slate-200">
          <span className="w-5 h-5 rounded-full bg-slate-800 text-[10px] font-bold text-slate-400 flex items-center justify-center uppercase">
            {row.director.slice(0, 1)}
          </span>
          {row.director}
        </span>
      </div>
    )}
    {Array.isArray(row.cast_json) && row.cast_json.length > 0 && (
      <div>
        <div className="font-mono text-[9.5px] uppercase tracking-[0.22em] text-slate-600 mb-1.5">
          Cast{row.cast_json.length > 12 ? ` · ${row.cast_json.length}` : ''}
        </div>
        {/* Two-line person chips when TVMaze cast (with photos +
            character names) is available, simple name chips when
            only Cinemeta name data is present. Same chip shell
            either way so the row reads consistently. */}
        <div className="flex items-start gap-2 flex-wrap">
          {row.cast_json.slice(0, 12).map((c, i) => (
            <span
              key={`${c.name}-${i}`}
              className="group/cast inline-flex items-center gap-2 h-12 pl-1 pr-3 rounded-full border border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900 transition"
              title={c.character ? `${c.name} as ${c.character}` : c.name}
            >
              {c.image ? (
                <img
                  src={c.image}
                  alt=""
                  className="w-10 h-10 rounded-full object-cover bg-slate-800 ring-1 ring-slate-700"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  loading="lazy"
                />
              ) : (
                <span className="w-10 h-10 rounded-full bg-slate-800 text-[14px] font-bold text-slate-400 flex items-center justify-center uppercase ring-1 ring-slate-700">
                  {(c.name || '?').slice(0, 1)}
                </span>
              )}
              <span className="flex flex-col leading-tight pr-1 min-w-0">
                <span className="text-[12px] font-semibold text-slate-100 truncate max-w-[14ch]">
                  {c.name}
                </span>
                {c.character && (
                  <span className="text-[10px] text-slate-500 truncate max-w-[14ch]">
                    {c.character}
                  </span>
                )}
              </span>
            </span>
          ))}
        </div>
      </div>
    )}
  </div>
);

// External links — IMDb, Wikipedia, YouTube. Anchors with
// target=_blank + noreferrer. The IMDb chip wears its
// amber accent for instant recognition; Wikipedia keeps
// neutral slate; YouTube uses the app's cyan accent.
const ExternalLinks = ({ row }) => (
  <div className="space-y-1.5">
    <div className="font-mono text-[9.5px] uppercase tracking-[0.22em] text-slate-600">More info</div>
    <div className="flex items-center gap-1.5 flex-wrap">
      {row.imdb_id && (
        <a
          href={`https://www.imdb.com/title/${encodeURIComponent(row.imdb_id)}/`}
          target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-amber-500/40 bg-amber-500/[0.08] text-amber-200 hover:bg-amber-500/15 hover:border-amber-400/60 transition font-mono text-[10px] font-bold uppercase tracking-[0.18em]"
        >
          IMDb
          <ArrowOutSvg />
        </a>
      )}
      <a
        href={`https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(row.title || '')}`}
        target="_blank" rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-slate-800 bg-slate-900/60 text-slate-300 hover:text-slate-100 hover:border-slate-700 transition font-mono text-[10px] font-bold uppercase tracking-[0.18em]"
      >
        Wikipedia
        <ArrowOutSvg />
      </a>
      {row.trailer_youtube_id && (
        <a
          href={`https://www.youtube.com/watch?v=${encodeURIComponent(row.trailer_youtube_id)}`}
          target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-cyan-500/40 bg-cyan-500/[0.08] text-cyan-200 hover:bg-cyan-500/15 hover:border-cyan-400/60 transition font-mono text-[10px] font-bold uppercase tracking-[0.18em]"
        >
          YouTube
          <ArrowOutSvg />
        </a>
      )}
    </div>
  </div>
);

export { DetailCredits, ExternalLinks };
