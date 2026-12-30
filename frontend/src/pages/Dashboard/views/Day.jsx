import React, { useEffect, useMemo, useRef } from 'react';
import { useAppContext } from '../../../contexts/AppContext';
import { HOUR, Needs, Playing, States, Weeks, scored, useClock } from '../bits';
import { clock, some } from '../say';

const LONG = 2.5 * HOUR; // how long a game is drawn
const ROW = 30;

/** Games of one sport in as few rows as fit. */
export function pack(games) {
  const free = [];
  const placed = games.map((game) => {
    let row = free.findIndex((t) => t <= game.at);
    if (row < 0) row = free.length;
    free[row] = game.at + LONG;
    return { game, row };
  });
  return { placed, rows: free.length };
}

/** Today from left to right: games, guide updates and how busy the app was, with a line at this moment. */
export default function Day({ data, now, onList }) {
  const { setActiveTab } = useAppContext();
  const t = useClock();
  const from = Math.floor((t - 8 * HOUR) / HOUR) * HOUR;
  const to = from + 24 * HOUR;
  const x = (at) => Math.min(100, Math.max(0, ((at - from) / (to - from)) * 100));
  const span = (a, b) => ({ left: `${x(a)}%`, width: `${Math.max(0.5, x(b) - x(a))}%` });
  const sports = useMemo(() => {
    const by = new Map();
    for (const g of [...(data.games || [])].sort((a, b) => a.at - b.at)) if (g.at < to - HOUR && g.at + LONG > from) by.set(g.sport, [...(by.get(g.sport) || []), g]);
    return [...by].map(([sport, games]) => ({ sport, ...pack(games) })).sort((a, b) => a.rows - b.rows);
  }, [data.games, from, to]);
  const scroller = useRef(null);
  useEffect(() => { const s = scroller.current; s.scrollLeft = s.scrollWidth * 0.33 - 60; }, []); // on a phone: start near now
  const most = Math.max(1, ...(data.busy || []).filter((b) => b.at >= from).map((b) => b.n));
  return (
    <>
      <div className="dash-box dash-day" ref={scroller} tabIndex={0} role="region" aria-label="Today, hour by hour"><div className="inner">
        <div className="lane hours" aria-hidden="true"><span /><div>{Array.from({ length: 8 }, (_, i) => from + (i * 3 + 1) * HOUR).map((h) => <span key={h} style={{ left: `${x(h)}%` }}>{new Date(h).toLocaleTimeString([], { hour: 'numeric' })}</span>)}</div></div>
        <div className="now" aria-hidden="true"><i style={{ left: `${x(t)}%` }} /></div>
        {!sports.length && <p className="soft">No games today</p>}
        {sports.map(({ sport, placed, rows }) => (
          <div className="lane" key={sport}><h2>{sport}</h2><div style={{ height: rows * ROW }}>
            {placed.map(({ game: g, row }) => (
              <button key={g.id} type="button" className={`bar${g.live ? ' on' : ''}${g.over ? ' over' : ''}`} style={{ ...span(g.at, g.at + LONG), top: row * ROW }} onClick={() => setActiveTab('liveevents')}
                data-tip={`${g.name}\n${g.league}, ${clock(g.at)}${g.on ? `, ${g.on}` : ''}${scored(g) ? `\n${g.away.score} to ${g.home.score}${g.live && g.clock ? `, ${g.clock}` : ''}` : ''}`}>
                {g.away.short || g.away.name || g.name} {scored(g) ? `${g.away.score}–${g.home.score}` : g.home.name ? 'at' : ''} {g.home.short || g.home.name}
              </button>
            ))}
          </div></div>
        ))}
        {data.guide && <div className="lane"><h2>Guide updates</h2><div style={{ height: 26 }}>{data.guide.updates.filter((u) => (u.to || t) > from).map((u) => <span key={u.from} className={`bar s-${u.ok ? 'good' : u.partly || !u.to ? 'part' : 'bad'}`} style={span(u.from, u.to || t)} data-tip={`${clock(u.from)}${u.to ? ` to ${clock(u.to)}` : ', still going'}\n${u.summary || ''}`} />)}</div></div>}
        {data.busy && <div className="lane"><h2>App in use</h2><div style={{ height: 44 }}>{data.busy.filter((b) => b.at >= from).map((b) => <span key={b.at} className="bar use" style={{ ...span(b.at, b.at + HOUR * 0.92), height: Math.max(2, (b.n / most) * 44) }} data-tip={`${clock(b.at)}\n${some(b.n, 'request')} a minute`} />)}</div></div>}
      </div></div>
      <div className="dash-panels">
        <section className="dash-box a"><h2>Accounts</h2><States accounts={data.accounts} onList={onList} tall /><h3>Expiring, week by week</h3><Weeks accounts={data.accounts} now={data.at} /></section>
        <div className="b dash-col"><Needs data={data} onList={onList} /><Playing now={now} /></div>
      </div>
    </>
  );
}
