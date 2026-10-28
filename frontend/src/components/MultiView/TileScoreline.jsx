import React from 'react';
import { statusKindOf, gameClockLine, hasTeams, isLinearStation } from './slateData';
import { TeamMark, teamArtOf } from './TeamArt';
import { LW } from './LineupShelf';

/**
 * The score line along the bottom of a tile playing a game from today's
 * slate: both teams, the score, and the clock. Read-only and click-through,
 * so it never steals the tile's own controls; it sits on a gradient so it
 * stays legible over bright ice and courts.
 */
// The score belongs to the game that was asked for, not necessarily to what
// the channel is airing: a generic channel (ESPN Deportes) can be showing a
// studio show or a different match. Only a channel whose name carries one
// of the teams is trusted to be showing this game; anything else is labelled
// as the requested game, in a quieter style.
const teamWords = (name) => String(name || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
// ESPN's carrier codes and the names channels actually use.
const CARRIER_NAMES = {
  cbssn: ['cbs sports network', 'cbssn', 'cbs sports'], fs1: ['fs1', 'fox sports 1'], fs2: ['fs2', 'fox sports 2'],
  espn: ['espn'], espn2: ['espn2', 'espn 2'], espnu: ['espnu', 'espn u'], tnt: ['tnt'], trutv: ['trutv', 'tru tv'],
  'bein sports': ['bein sports', 'bein'], nbcsn: ['nbcsn', 'nbc sports'], 'usa net': ['usa network'], golf: ['golf channel'],
  'golf chnl': ['golf channel'], acc: ['acc network'], secn: ['sec network'], btn: ['big ten network', 'btn'], nfl: ['nfl network'],
  'nba tv': ['nba tv'], 'nhl network': ['nhl network'], mlbn: ['mlb network'], tudn: ['tudn'], univision: ['univision'], telemundo: ['telemundo']
};
function carriesEvent(channel, event) {
  // Only real networks: an "ESPN+ 002" slot carries whatever is on that
  // slot today, so a streaming carrier never confirms the game.
  return (Array.isArray(event.broadcasts) ? event.broadcasts : []).filter(isLinearStation).some((b) => {
    const code = String(b || '').toLowerCase().trim();
    if (!code) return false;
    const names = CARRIER_NAMES[code] || [code];
    // Whole words only: "espn" must not match "ESPN+ 22" slots, which carry
    // whatever game is on that slot today.
    return names.some((n) => new RegExp(`(^|[^a-z0-9+])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9+])`, 'i').test(channel));
  });
}
export function channelShowsEvent(channelName, event) {
  const channel = String(channelName || '').toLowerCase();
  if (!channel || !event) return false;
  // A channel named for one of the teams, or the network ESPN says carries
  // the game (CBS Sports Network for CBSSN).
  return [event.home_team, event.away_team].some((t) => teamWords(t).some((w) => channel.includes(w))) || carriesEvent(channel, event);
}

const TileScoreline = ({ event, channelName }) => {
  if (!event || !hasTeams(event) || statusKindOf(event) === 'scheduled') return null;
  const away = event.away_score ?? 0;
  const home = event.home_score ?? 0;
  const confirmed = channelShowsEvent(channelName, event);
  return (
    <div
      className="pointer-events-none absolute left-0 right-0 bottom-0 z-10 flex items-center gap-2 px-3 pt-6 pb-2"
      style={{ background: 'linear-gradient(to top, rgba(14,15,18,0.92), rgba(14,15,18,0.6) 60%, transparent)' }}
      aria-label={`${confirmed ? '' : 'Requested game: '}${event.away_team} ${away}, ${event.home_team} ${home}, ${gameClockLine(event)}`}
    >
      {!confirmed && (
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap" style={{ color: LW.faint }} title="The game you asked for. This channel may be airing something else right now.">
          Requested
        </span>
      )}
      <TeamMark name={event.away_team} art={teamArtOf(event, 'away')} size={26} />
      <span className="text-[15px] font-medium truncate" style={{ color: confirmed ? LW.text : LW.dim }}>
        {event.away_team} <span className="font-bold tabular-nums">{away}</span>
        <span className="mx-1.5" style={{ color: LW.faint }}>|</span>
        {event.home_team} <span className="font-bold tabular-nums">{home}</span>
      </span>
      <TeamMark name={event.home_team} art={teamArtOf(event, 'home')} size={26} />
      <span className="flex-1" />
      <span className="text-[15px] font-semibold tabular-nums whitespace-nowrap" style={{ color: confirmed ? LW.text : LW.dim }}>{gameClockLine(event)}</span>
    </div>
  );
};

export default React.memo(TileScoreline);
