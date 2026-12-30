import React from 'react';
import { useAppContext } from '../../../contexts/AppContext';
import { Crest, GuideBox, Needs, Playing, States, StorageBox, When, scored } from '../bits';
import { clock, num, some, split, top, usable } from '../say';

/** Games first: what is on, what is next, and whether everything is ready to play them. */
export default function GameDay({ data, now, onList }) {
  const { setActiveTab } = useAppContext();
  const { live, next } = split(data.games);
  const big = top(data.games);
  const later = [...live, ...next].filter((g) => !big.includes(g));
  const go = () => setActiveTab('liveevents');
  const { accounts: a } = data;
  return (
    <>
      {big.length ? <ul className="dash-matches">{big.map((g) => (
        <li key={g.id}><button type="button" className="dash-box" onClick={go}><span className="dash-row"><When game={g} /><span className="soft">{[g.league, g.on].filter(Boolean).join(', ')}</span></span>
          {[g.away, g.home].map((s, i) => <span className="side" key={i}><Crest side={s} /><span>{s.name || g.name}</span><b>{scored(g) ? s.score : ''}</b></span>)}</button></li>
      ))}</ul> : <section className="dash-box"><h2>No more games today</h2></section>}
      <div className="dash-panels">
        <section className="dash-box c"><h2>Accounts</h2><p><span className="dash-big">{num(usable(data))}</span> <span className="soft">ready to play</span></p><States accounts={a} /><p className="soft">{some(a.soon, 'expires', 'expire')} this week, {num(a.month)} in 30 days</p></section>
        <div className="c"><GuideBox guide={data.guide} now={data.at} /></div>
        <div className="c"><StorageBox storage={data.storage} /></div>
        {later.length > 0 && <section className="dash-box a"><div className="dash-row"><h2>Also today</h2><button type="button" className="dash-link" onClick={go}>All games</button></div>
          <ul className="dash-later">{later.slice(0, 24).map((g) => <li key={g.id} data-tip={`${g.name}\n${g.league}${g.on ? `, ${g.on}` : ''}`}><span className={g.live ? 'live' : 'soft'}>{g.live ? 'Now' : clock(g.at)}</span><Crest side={g.away} /><Crest side={g.home} /><span>{g.away.short || g.away.name || g.name} {g.home.name ? 'at' : ''} {g.home.short || g.home.name}</span></li>)}</ul></section>}
        <div className={`${later.length ? 'b' : 'a'} dash-col`}><Needs data={data} onList={onList} /><Playing now={now} /></div>
      </div>
    </>
  );
}
