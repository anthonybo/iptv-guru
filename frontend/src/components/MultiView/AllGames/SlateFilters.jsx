import React from 'react';
import { FONT_DISPLAY, FONT_BODY, FONT_MONO } from '../slateFonts';
import { themeFor } from './leagueTheme';

/** Top of the slate: the date, search box, state pills, sport chips and REFRESH. */
export default function SlateFilters({
  today, aiEnabled, searchQuery, setSearchQuery, searchInputRef, shownCount, totalCount,
  counts, statusFilter, setStatusFilter, sportOptions, sportFilter, setSportFilter, loading, fetchEvents
}) {
  return (
    <div
      className="relative flex-shrink-0 px-4 pt-3 pb-3"
      style={{ borderBottom: '1px solid #1f2632' }}
    >
      {/* Date strip — small accent showing what slate we're looking at */}
      <div className="flex items-baseline gap-3 mb-3">
        <span
          className="text-[11px] uppercase tracking-[0.28em]"
          style={{ fontFamily: FONT_MONO, color: '#475569' }}
        >
          {new Date(today + 'T00:00:00').toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric'
          })}
        </span>
        <span
          className="text-[10px] tracking-[0.18em]"
          style={{ fontFamily: FONT_MONO, color: '#334155' }}
        >
          &mdash; live, scheduled, and final
        </span>
        {aiEnabled && (
          <span
            title="AI channel matching is on: broadcasters tagged ✦AI were resolved by AI, and clicking PLAY uses AI to pick the right channel."
            className="ml-auto inline-flex items-center gap-1.5 px-2 py-0.5 text-[9.5px] tracking-[0.12em]"
            style={{
              fontFamily: FONT_MONO,
              fontWeight: 700,
              color: '#67e8f9',
              background: 'rgba(34,211,238,0.10)',
              border: '1px solid rgba(34,211,238,0.3)',
              borderRadius: '3px'
            }}
          >
            ✦ AI MATCHING ON
          </span>
        )}
      </div>

      {/* Search input — broadcaster console style, scanline-toned
          chrome that matches the modal's CRT aesthetic. Tokenised
          query so "lakers warriors" works the same as
          "warriors lakers". */}
      <div className="mt-4">
        <div
          className="relative flex items-center"
          style={{
            background: searchQuery ? 'rgba(56,189,248,0.06)' : 'rgba(255,255,255,0.025)',
            border: `1px solid ${searchQuery ? 'rgba(56,189,248,0.45)' : '#1f2632'}`,
            borderRadius: '2px',
            transition: 'background 120ms, border-color 120ms',
            boxShadow: searchQuery ? '0 0 0 3px rgba(56,189,248,0.06)' : 'none'
          }}
        >
          <span
            className="pl-3 pr-2 select-none"
            style={{
              fontFamily: FONT_DISPLAY,
              fontSize: '11px',
              letterSpacing: '0.22em',
              color: searchQuery ? '#7dd3fc' : '#475569',
              borderRight: '1px solid #1f2632',
              alignSelf: 'stretch',
              display: 'flex',
              alignItems: 'center'
            }}
          >
            ▸ FIND
          </span>
          <svg
            className="ml-3 flex-shrink-0"
            style={{ width: 14, height: 14, color: searchQuery ? '#7dd3fc' : '#64748b' }}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(ev) => setSearchQuery(ev.target.value)}
            onKeyDown={(ev) => { if (ev.key === 'Escape' && searchQuery) { ev.stopPropagation(); setSearchQuery(''); } }}
            placeholder="Team, league, sport, or broadcaster…"
            spellCheck={false}
            autoComplete="off"
            className="flex-1 bg-transparent px-3 py-2.5 outline-none"
            style={{
              fontFamily: FONT_BODY,
              fontSize: '13px',
              color: '#f1f5f9',
              letterSpacing: '0.01em'
            }}
          />
          {searchQuery && (
            <>
              <span
                className="px-2 select-none"
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: '10px',
                  color: '#7dd3fc',
                  letterSpacing: '0.05em'
                }}
              >
                {shownCount}/{totalCount}
              </span>
              <button
                type="button"
                onClick={() => { setSearchQuery(''); searchInputRef.current?.focus(); }}
                title="Clear search (Esc)"
                aria-label="Clear search"
                className="mr-2 flex items-center justify-center w-6 h-6 transition"
                style={{
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid #2a3340',
                  borderRadius: '2px',
                  color: '#94a3b8'
                }}
                onMouseEnter={(ev) => { ev.currentTarget.style.background = 'rgba(239,68,68,0.18)'; ev.currentTarget.style.color = '#fca5a5'; }}
                onMouseLeave={(ev) => { ev.currentTarget.style.background = 'rgba(255,255,255,0.04)'; ev.currentTarget.style.color = '#94a3b8'; }}
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Status filter row — chunky scoreboard pills */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {[
          { id: 'all',       label: 'ALL',       count: counts.all,       color: '#cbd5e1' },
          { id: 'live',      label: 'LIVE',      count: counts.live,      color: '#ef4444' },
          { id: 'scheduled', label: 'SCHEDULED', count: counts.scheduled, color: '#fbbf24' },
          { id: 'final',     label: 'FINAL',     count: counts.final,     color: '#94a3b8' }
        ].map((opt) => {
          const active = statusFilter === opt.id;
          return (
            <button
              key={opt.id}
              onClick={() => setStatusFilter(opt.id)}
              className="inline-flex items-center gap-2 px-3 py-1.5 transition"
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: '12px',
                letterSpacing: '0.12em',
                background: active ? `${opt.color}22` : 'rgba(255,255,255,0.03)',
                border: `1px solid ${active ? opt.color + '99' : '#1f2632'}`,
                color: active ? opt.color : '#94a3b8',
                borderRadius: '2px'
              }}
            >
              {opt.label}
              <span
                className="inline-flex items-center justify-center min-w-[20px] h-[18px] px-1"
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: '10px',
                  fontWeight: 700,
                  letterSpacing: 0,
                  background: active ? opt.color : 'rgba(255,255,255,0.06)',
                  color: active ? '#0a0d14' : '#cbd5e1',
                  borderRadius: '2px'
                }}
              >
                {opt.count}
              </span>
            </button>
          );
        })}

        <div className="flex-1" />

        <button
          onClick={() => fetchEvents(true)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 transition disabled:opacity-50"
          style={{
            fontFamily: FONT_DISPLAY,
            fontSize: '11px',
            letterSpacing: '0.15em',
            background: 'rgba(56,189,248,0.08)',
            border: '1px solid rgba(56,189,248,0.3)',
            color: '#7dd3fc',
            borderRadius: '2px'
          }}
        >
          <svg
            className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            strokeWidth={2.5}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          {loading ? 'LOADING' : 'REFRESH'}
        </button>
      </div>

      {/* Sport filter row — compact chips, only shown if >1 sport */}
      {sportOptions.length > 1 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span
            className="mr-1 text-[10px] uppercase"
            style={{ fontFamily: FONT_MONO, color: '#64748b', letterSpacing: '0.18em' }}
          >
            ▸ Sport
          </span>
          {sportOptions.map((s) => {
            const active = sportFilter === s;
            const t = s === 'all' ? null : themeFor(s, null);
            return (
              <button
                key={s}
                onClick={() => setSportFilter(s)}
                className="px-2 py-1 transition"
                style={{
                  fontFamily: FONT_BODY,
                  fontSize: '11px',
                  fontWeight: 600,
                  letterSpacing: '0.04em',
                  background: active && t
                    ? `${t.color}26`
                    : active
                      ? 'rgba(255,255,255,0.08)'
                      : 'rgba(255,255,255,0.03)',
                  border: `1px solid ${active && t ? t.color + '80' : active ? '#475569' : '#1f2632'}`,
                  color: active && t ? '#fff' : active ? '#f1f5f9' : '#cbd5e1',
                  borderRadius: '2px'
                }}
              >
                {s === 'all' ? 'All' : s}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
