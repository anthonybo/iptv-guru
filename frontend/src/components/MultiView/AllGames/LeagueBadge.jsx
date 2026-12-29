import React from 'react';
import { FONT_DISPLAY, FONT_MONO } from '../slateFonts';
import { formatLocalTime } from '../slateData';
import { shortLeagueLabel, STATUS_THEME } from './leagueTheme';

/* ── Sport / League badge (tier-aware) ────────
    Three layers of league differentiation:
      1. Top accent stripe (3px) — tier color
         (gold=pro-major, cream=NCAA, cyan=
         international, slate=pro-other). The
         eye reads this band before parsing
         text — scanning a 50-event stack, the
         user maps "gold-topped row = MLB,
         cream-topped = NCAA" within seconds.
      2. Body saturation — college tier desats
         to ~55% so brighter pro badges win
         the eye on a crowded list.
      3. League text color — accent-coloured
         for non-default tiers, so even if the
         stripe is occluded the text still
         tier-codes itself.
 */
export function LeagueBadge({ e, sport }) {
  return (
    <div className="flex-shrink-0 flex flex-col items-center justify-center w-[88px]">
      <div
        className="w-full overflow-hidden text-center"
        style={{
          // Body gradient — desaturate for college via the
          // alpha suffix; pro tiers keep the strong fill.
          background: sport.tier === 'college'
            ? `linear-gradient(180deg, ${sport.color}15, ${sport.color}06)`
            : `linear-gradient(180deg, ${sport.color}25, ${sport.color}0d)`,
          border: `1px solid ${sport.color}${sport.tier === 'college' ? '38' : '55'}`,
          borderRadius: '2px',
          position: 'relative'
        }}
        title={e.league_name || sport.label}
      >
        {/* Tier accent stripe — top edge.
            Only renders for classifiable tiers; minor
            and unknown stay clean. The boxShadow
            gives a subtle glow so the stripe reads
            even when the row background tints (hover
            / picking states). */}
        {sport.tierAccent && (
          <div
            aria-hidden="true"
            style={{
              height: 3,
              background: sport.tierAccent,
              boxShadow: `0 1px 6px ${sport.tierAccent}${Math.round(sport.tierAccentGlow * 255).toString(16).padStart(2, '0')}`
            }}
          />
        )}
        <div className="px-2 pt-1.5 pb-2">
          <div
            className="leading-none"
            style={{
              fontFamily: FONT_DISPLAY,
              fontSize: '11px',
              letterSpacing: '0.15em',
              color: sport.color,
              filter: sport.tier === 'college'
                ? 'brightness(0.85) saturate(0.6)'
                : 'brightness(1.4) saturate(1.2)'
            }}
          >
            {sport.label}
          </div>
          <div
            className="mt-1 leading-none"
            style={{
              fontFamily: FONT_MONO,
              fontSize: '9px',
              fontWeight: 700,
              letterSpacing: '0.1em',
              // League text picks up the tier accent
              // color so the differentiator is visible
              // even without the stripe (e.g. when
              // the stripe area is hidden by the
              // hover background).
              color: sport.tierAccent || '#cbd5e1',
              textShadow: sport.tierAccent
                ? `0 0 8px ${sport.tierAccent}40`
                : 'none'
            }}
          >
            {shortLeagueLabel(e.league_name, sport.tier, sport.tag)}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Status pill ───────────────────────────────
export function StatusPill({ e, kind }) {
  const sTheme = STATUS_THEME[kind];
  return (
    <div className="flex-shrink-0 flex items-center justify-center w-[92px]">
      <div
        className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 w-full"
        style={{
          background: sTheme.bg,
          border: `1px solid ${sTheme.border}`,
          borderRadius: '2px'
        }}
      >
        {kind === 'live' && (
          <span className="relative flex h-2 w-2">
            <span
              className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-70"
              style={{ background: sTheme.dot }}
            />
            <span
              className="relative inline-flex rounded-full h-2 w-2"
              style={{ background: sTheme.dot, boxShadow: `0 0 6px ${sTheme.dot}` }}
            />
          </span>
        )}
        {kind === 'scheduled' && (
          <svg className="w-3 h-3" fill="none" stroke={sTheme.dot} viewBox="0 0 24 24" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        )}
        {kind === 'final' && (
          <svg className="w-3 h-3" fill={sTheme.dot} viewBox="0 0 24 24">
            <path d="M5 13l4 4L19 7" stroke={sTheme.dot} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
        <span
          style={{
            fontFamily: FONT_DISPLAY,
            fontSize: '12px',
            letterSpacing: '0.12em',
            color: sTheme.text,
            lineHeight: 1
          }}
        >
          {kind === 'live'
            ? (e.game_clock || 'LIVE')
            : kind === 'final'
              ? 'FINAL'
              : formatLocalTime(e.event_start).replace(/\s/g, ' ')}
        </span>
      </div>
    </div>
  );
}
