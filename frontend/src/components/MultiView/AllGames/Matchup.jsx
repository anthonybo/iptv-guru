import React from 'react';
import { FONT_BODY, FONT_MONO } from '../slateFonts';
import { teamMonogram, teamHue } from '../slateData';

// ─── Team display helpers ─────────────────────────────────────────────
// live_events doesn't carry team logo URLs (the table was built before
// we cared about per-team branding), so we synthesise a stable 2-3
// letter monogram + hashed color per team name. Same visual idea as
// the channel-row monograms — gives the eye a fixed shape/color to
// anchor on while scanning, without us having to pull team logos from
// ESPN's CDN (which needs team IDs we don't currently store).
function TeamTile({ name }) {
  const initials = teamMonogram(name);
  const hue = teamHue(name);
  return (
    <span
      aria-hidden
      className="inline-flex items-center justify-center flex-shrink-0"
      style={{
        width: 32,
        height: 32,
        borderRadius: 4,
        background: `hsla(${hue}, 45%, 24%, 0.55)`,
        border: `1px solid hsla(${hue}, 60%, 50%, 0.45)`,
        fontFamily: FONT_MONO,
        fontSize: 11,
        fontWeight: 800,
        letterSpacing: '0.06em',
        color: `hsla(${hue}, 70%, 78%, 1)`,
        textShadow: '0 1px 0 rgba(0,0,0,0.4)'
      }}
    >
      {initials}
    </span>
  );
}

/* ── Matchup + score ───────────
      Stacked vertical layout (away over home) —
      each team gets its own line with monogram
      tile + full name + per-team score. The old
      horizontal "Away AT Home" layout was
      competing with the score block for ~250px
      of width and aggressively truncated long
      city names to 3-5 chars ("Tex…", "Los A…").
      Stacked gives each name the full row width,
      so "Los Angeles Angels" reads in full. The
      `title` attribute carries the full team
      name for hover even when truncation kicks
      in on a very narrow viewport. */
export default function Matchup({ e, kind, hasScore }) {
  return (
    <div className="flex flex-col gap-1.5">
      {(() => {
        // Team-less events (tennis tournaments, racing,
        // individual sports) store home/away as the
        // literal "Unknown" while the real identity lives
        // in event_name ("Roland Garros"). Render a single
        // event-name row instead of two "Unknown" lines.
        const isPh = (t) => !t || ['unknown', 'tbd', 'tba', 'n/a', 'na'].includes(String(t).trim().toLowerCase());
        const teamless = isPh(e.away_team) && isPh(e.home_team) && e.event_name;
        return teamless
          ? [{ name: e.event_name, score: null, side: 'EVENT' }]
          : [
              { name: e.away_team, score: e.away_score, side: 'AWAY' },
              { name: e.home_team, score: e.home_score, side: 'HOME' }
            ];
      })().map((t, idx) => {
        // Winner detection on finals — bold + bright vs dimmed.
        const isFinal = kind === 'final';
        const hasOpponentScore = isFinal && hasScore;
        const isWinner =
          hasOpponentScore &&
          t.score != null &&
          (idx === 0
            ? (e.away_score ?? 0) > (e.home_score ?? 0)
            : (e.home_score ?? 0) > (e.away_score ?? 0));
        const isLoser =
          hasOpponentScore &&
          t.score != null &&
          !isWinner &&
          (e.away_score ?? 0) !== (e.home_score ?? 0);
        return (
          <div
            key={t.side}
            className="flex items-center gap-2.5 min-w-0"
            title={t.name || ''}
          >
            <TeamTile name={t.name || ''} />
            <span
              className="truncate"
              style={{
                fontFamily: FONT_BODY,
                fontSize: '14px',
                fontWeight: isWinner ? 700 : 600,
                color: isLoser ? '#94a3b8' : isFinal ? '#e2e8f0' : '#f1f5f9',
                letterSpacing: '-0.005em',
                flex: '1 1 auto',
                minWidth: 0
              }}
            >
              {t.name || <span style={{ color: '#475569' }}>—</span>}
            </span>
            {/* Per-team score (right-aligned, scoreboard yellow) */}
            {hasScore && (
              <span
                className="flex-shrink-0 inline-flex items-center justify-end tabular-nums"
                style={{
                  fontFamily: FONT_MONO,
                  fontSize: '17px',
                  fontWeight: 700,
                  color: isLoser
                    ? '#cbd5e1'
                    : isFinal
                      ? '#fde68a'
                      : '#fbcf3a',
                  letterSpacing: '0.04em',
                  lineHeight: 1,
                  minWidth: 32
                }}
              >
                {t.score ?? 0}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
