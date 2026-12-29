import React from 'react';
import { FONT_DISPLAY } from '../slateFonts';
import { statusKindOf } from '../slateData';
import { themeFor } from './leagueTheme';
import { LeagueBadge, StatusPill } from './LeagueBadge';
import Matchup from './Matchup';
import CarrierChips from './CarrierChips';
import SearchProgressPanel from './SearchProgressPanel';

/** One game on the slate: league, state, teams, carriers, Play, and its search progress. */
export default function SlateEventRow({
  e, picking, searchProgress, nowTick, onPickBroadcaster,
  handlePick, handlePickBroadcaster, handleCancel, onDismissProgress
}) {
  const kind = statusKindOf(e);
  const sport = themeFor(e.sport_type, e.league_name);
  const isPickingThis = picking?.kind === 'event' && picking.id === e.event_id;
  const isOtherPicking = Boolean(picking) && !isPickingThis;
  const hasScore = e.home_score != null || e.away_score != null;

  return (
    <li
      className="relative group"
      style={{
        background: isPickingThis ? 'rgba(56,189,248,0.04)' : 'transparent',
        transition: 'background 150ms'
      }}
      onMouseEnter={(ev) => {
        if (!isPickingThis) ev.currentTarget.style.background = 'rgba(255,255,255,0.025)';
      }}
      onMouseLeave={(ev) => {
        if (!isPickingThis) ev.currentTarget.style.background = 'transparent';
      }}
    >
      {/* Sport-color left rail — defines the row */}
      <div
        aria-hidden="true"
        className="absolute left-0 top-0 bottom-0 transition-all"
        style={{
          width: '4px',
          background: sport.color,
          opacity: kind === 'final' ? 0.35 : 1,
          boxShadow: kind === 'live' ? `0 0 12px ${sport.color}80` : 'none'
        }}
      />

      <div className="flex items-stretch gap-4 pl-6 pr-4 py-4">
        <LeagueBadge e={e} sport={sport} />
        <StatusPill e={e} kind={kind} />
        <div className="flex-1 min-w-0">
          <Matchup e={e} kind={kind} hasScore={hasScore} />
          <CarrierChips
            e={e}
            picking={picking}
            onPickBroadcaster={onPickBroadcaster}
            handlePickBroadcaster={handlePickBroadcaster}
            handleCancel={handleCancel}
          />
        </div>

        {/* ── Play / Cancel button ─────────────────── */}
        <div className="flex-shrink-0 flex items-center">
          {isPickingThis ? (
            <button
              onClick={handleCancel}
              title="Cancel this search"
              className="inline-flex items-center gap-2 px-4 py-2.5 transition"
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: '12px',
                letterSpacing: '0.15em',
                background: '#7f1d1d',
                color: '#fee2e2',
                border: '1px solid #b91c1c',
                borderRadius: '2px',
                boxShadow: '0 0 0 1px rgba(239,68,68,0.2), 0 4px 12px -4px rgba(239,68,68,0.5)'
              }}
              onMouseEnter={(ev) => { ev.currentTarget.style.background = '#991b1b'; }}
              onMouseLeave={(ev) => { ev.currentTarget.style.background = '#7f1d1d'; }}
            >
              <svg className="animate-spin w-3.5 h-3.5" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
              </svg>
              CANCEL
            </button>
          ) : (
            <button
              onClick={() => handlePick(e)}
              disabled={isOtherPicking}
              className="inline-flex items-center gap-2 px-4 py-2.5 transition"
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: '12px',
                letterSpacing: '0.15em',
                background: isOtherPicking ? 'rgba(255,255,255,0.04)' : '#0c2a4a',
                color: isOtherPicking ? '#475569' : '#bae6fd',
                border: `1px solid ${isOtherPicking ? '#1f2632' : '#1d4ed8'}`,
                borderRadius: '2px',
                cursor: isOtherPicking ? 'not-allowed' : 'pointer',
                boxShadow: isOtherPicking ? 'none' : '0 0 0 1px rgba(59,130,246,0.15)'
              }}
              onMouseEnter={(ev) => {
                if (!isOtherPicking) {
                  ev.currentTarget.style.background = '#1e3a8a';
                  ev.currentTarget.style.color = '#dbeafe';
                }
              }}
              onMouseLeave={(ev) => {
                if (!isOtherPicking) {
                  ev.currentTarget.style.background = '#0c2a4a';
                  ev.currentTarget.style.color = '#bae6fd';
                }
              }}
            >
              <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z" />
              </svg>
              PLAY
            </button>
          )}
        </div>
      </div>
      {searchProgress?.eventId === e.event_id && (isPickingThis || searchProgress.result) && (
        <SearchProgressPanel
          progress={searchProgress}
          now={nowTick}
          accent={sport.color}
          onDismiss={onDismissProgress}
          onRetry={isOtherPicking ? null : () => handlePick(e)}
        />
      )}
    </li>
  );
}
