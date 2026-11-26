import React from 'react';
import { hostOf, CONTAINER_PLAYABILITY, HEALTH_THEME, healthOf, TYPE_THEME } from './sourceRanking';

/**
 * SourceCard — replaces the old single-line truncated pill. Shows the
 * three pieces of information needed to disambiguate one IPTV account
 * from another on the same upstream host:
 *
 *   1. Host — large mono headline ("lordstreams.live")
 *   2. Account — username pill underneath ("nregxzn55")
 *   3. Type badge — color-coded rail (xtream / stalker / m3u)
 *
 * Plus optional health signals when the source flags itself as dead:
 *   - Inactive/expired/error account_status → rose ring + tag
 *   - The active source gets a cyan rail + a pulsing "● PLAYING" chip.
 *
 * Sized for a 2-column grid on the detail page (min 220px wide), so a
 * dozen+ sources stack cleanly without wrapping into a meaningless pill
 * jungle.
 */
const PLAY_THEME = {
  works: 'text-emerald-300 bg-emerald-500/[0.08] ring-emerald-500/25',
  untested: 'text-slate-400 bg-slate-900/60 ring-slate-700/60',
  fails: 'text-rose-300 bg-rose-500/[0.08] ring-rose-500/25',
};

const SourceCard = ({ source, active, onClick, index }) => {
  const type = (source.source_type || '').toLowerCase();
  const theme = TYPE_THEME[type] || TYPE_THEME.default;
  const host = source.source_nickname || hostOf(source.source_name) || 'unknown';
  const account = source.source_username || null;
  const health = healthOf(source);
  const healthTheme = HEALTH_THEME[health.status] || null;
  const isDead = healthTheme?.tone === 'bad';
  const isUnhealthy = Boolean(healthTheme);
  const ext = String(source.container_extension || '').toLowerCase();
  const containerInfo = CONTAINER_PLAYABILITY[ext] || null;

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${host}${account ? ` · ${account}` : ''}${health.reason ? ` · ${health.reason}` : ''}`}
      className={`group/src relative flex items-stretch gap-2.5 overflow-hidden rounded-lg border text-left transition ${
        active
          ? 'border-cyan-500/40 bg-cyan-500/[0.06] shadow-[0_0_0_1px_rgba(34,211,238,0.15)_inset,0_4px_18px_-8px_rgba(34,211,238,0.4)]'
          : isDead
          ? 'border-rose-500/25 bg-slate-900/40 hover:border-rose-500/40 hover:bg-rose-500/[0.04]'
          : isUnhealthy
          ? 'border-amber-500/25 bg-slate-900/40 hover:border-amber-500/40 hover:bg-amber-500/[0.04]'
          : 'border-slate-800 bg-slate-900/40 hover:border-slate-700 hover:bg-slate-900/70'
      }`}
    >
      {/* Color rail — same idiom as MultiViewRail / FavoritesStrip / etc. */}
      <span
        aria-hidden
        className={`relative w-[3px] flex-shrink-0 self-stretch bg-gradient-to-b ${
          active ? 'from-cyan-300 to-cyan-500 shadow-[0_0_10px_rgba(34,211,238,0.5)]' : theme.rail + ' opacity-70 group-hover/src:opacity-100'
        } transition`}
      >
        {active && (
          <span className="absolute -top-0.5 -left-0.5 -right-0.5 h-1.5 rounded-full bg-cyan-300 animate-pulse" />
        )}
      </span>

      {/* Body */}
      <div className="flex-1 min-w-0 py-2 pr-2.5">
        {/* Top row — host + type pill + active indicator */}
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`flex-shrink-0 inline-flex items-center px-1.5 py-px rounded-sm font-mono text-[8.5px] tracking-[0.12em] ring-1 ${
            active ? 'ring-cyan-500/40 text-cyan-200 bg-cyan-500/10'
                   : 'ring-slate-700/60 text-slate-400 bg-slate-900/60'
          }`}>
            {theme.label}
          </span>
          <span
            className={`flex-1 min-w-0 truncate font-mono text-[12px] tracking-tight leading-tight ${
              active ? 'text-cyan-100' : 'text-slate-100'
            }`}
          >
            {host}
          </span>
          {active && (
            <span className="flex-shrink-0 inline-flex items-center gap-1 px-1 py-px rounded-sm font-mono text-[8.5px] uppercase tracking-[0.14em] text-cyan-300">
              <span className="w-1 h-1 rounded-full bg-cyan-400 animate-pulse" />
              playing
            </span>
          )}
        </div>

        {/* Bottom row — account chip + index + health tag */}
        <div className="mt-1 flex items-center gap-1.5 min-w-0">
          {account ? (
            <span className="flex-shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm font-mono text-[10px] text-slate-400 bg-slate-900/60 ring-1 ring-slate-800">
              <svg viewBox="0 0 24 24" className="w-2.5 h-2.5 opacity-60" fill="none" stroke="currentColor" strokeWidth={2}>
                <circle cx="12" cy="8" r="4" />
                <path d="M4 22a8 8 0 0116 0" />
              </svg>
              <span className="truncate max-w-[140px]">{account}</span>
            </span>
          ) : (
            <span className="text-[10px] font-mono text-slate-600">no account</span>
          )}
          <span className="flex-shrink-0 text-[9px] font-mono text-slate-600 tabular-nums">
            #{(index ?? 0) + 1}
          </span>
          {/* Whether this account plays (its last stream test, 2026-11-25). */}
          {source.play_state && (
            <span
              className={`flex-shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm font-mono text-[9px] uppercase tracking-[0.12em] ring-1 ${PLAY_THEME[source.play_state]}`}
              title={source.play_state === 'works' ? 'This account passed a stream test recently' : source.play_state === 'fails' ? 'This account failed its last stream test' : 'This account has not been stream-tested recently'}
            >
              <span aria-hidden className="w-1 h-1 rounded-full bg-current" />
              {source.play_state === 'works' ? `plays${source.test_ms ? ` · ${(source.test_ms / 1000).toFixed(1)} s` : ''}` : source.play_state === 'fails' ? 'failed test' : 'untested'}
            </span>
          )}
          {/* Connection slots on the account right now (2026-11-26): shared accounts fill up with other people. */}
          {source.slot && source.slot.state !== 'unknown' && (
            <span
              className={`flex-shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-sm font-mono text-[9px] uppercase tracking-[0.12em] ring-1 ${source.slot.state === 'free' ? 'text-emerald-300 bg-emerald-500/[0.08] ring-emerald-500/25' : 'text-amber-300 bg-amber-500/[0.08] ring-amber-500/25'}`}
              title={source.slot.state === 'free' ? `${source.slot.active} of ${source.slot.max} connections in use: room to play` : source.slot.state === 'full' ? `All ${source.slot.max} connections in use (by others, unless it's playing here); a new one is likely to stall` : 'The provider refused this login'}
            >
              {source.slot.state === 'free' ? `${source.slot.max - source.slot.active} free` : source.slot.state === 'full' ? `full ${source.slot.active}/${source.slot.max}` : 'refused'}
            </span>
          )}
          {containerInfo && (
            <span
              className={`flex-shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-sm font-mono text-[9px] uppercase tracking-[0.12em] ring-1 ${
                containerInfo.tone === 'ok'
                  ? 'text-emerald-300 bg-emerald-500/[0.08] ring-emerald-500/25'
                  : containerInfo.tone === 'mixed'
                  ? 'text-amber-300 bg-amber-500/[0.08] ring-amber-500/25'
                  : 'text-rose-300 bg-rose-500/[0.08] ring-rose-500/25'
              }`}
              title={
                containerInfo.tone === 'bad'
                  ? `.${ext} repackaged server-side via ffmpeg — plays, but mp4/mkv is lighter on the backend`
                  : containerInfo.tone === 'mixed'
                  ? `.${ext} plays for common codecs; HEVC/AC-3 trigger a backend transcode`
                  : `.${ext} plays natively in browser`
              }
            >
              {containerInfo.label}
            </span>
          )}
          {healthTheme && health.label && (
            <span
              className={`flex-shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm font-mono text-[9px] uppercase tracking-[0.12em] ring-1 ${healthTheme.text} ${healthTheme.bg} ${healthTheme.ring}`}
              title={health.reason}
            >
              {isDead && (
                <span aria-hidden className="w-1 h-1 rounded-full bg-current" />
              )}
              {health.label}
            </span>
          )}
        </div>
      </div>
    </button>
  );
};

export default SourceCard;
