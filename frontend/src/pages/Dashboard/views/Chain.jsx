import React, { useState } from 'react';
import { Busy, Dot, Games, Needs, Playing, States, Weeks } from '../bits';
import { ago, clock, num, short, some, split, usable } from '../say';

const DEEP = {
  accounts: ({ data, onList }) => <section className="dash-box"><h2>Accounts</h2><States accounts={data.accounts} onList={onList} tall /><h3>Expiring, week by week</h3><Weeks accounts={data.accounts} now={data.at} /></section>,
  channels: ({ data: { accounts: { channels: { servers } } }, onList }) => (
    <section className="dash-box"><h2>Where the channels are</h2><ul className="dash-servers">{servers.map((s) => <li key={s.name}><button type="button" onClick={() => onList({ server: s.name })}><span>{s.name}</span><i><i style={{ width: `${(s.channels / (servers[0].channels || 1)) * 100}%` }} /></i><b>{num(s.channels)}</b></button></li>)}</ul></section>
  ),
  guide: ({ data }) => (
    <section className="dash-box"><h2>Guides in use</h2>{!data.guide && <p className="soft">The guides couldn’t be read</p>}
      <ul className="dash-guides">{data.guide?.guides.map((g) => <li key={g.id}><Dot state={g.failed ? 'part' : g.loadedAt ? 'good' : 'none'} /><span>{g.name}</span><span className="soft">{some(g.channels, 'channel')}, {g.failed ? 'couldn’t be updated' : g.loadedAt ? `updated ${ago(g.loadedAt, data.at)}` : 'not loaded yet'}</span></li>)}</ul>
    </section>
  ),
  games: ({ data }) => <Games games={data.games} max={16} />,
  watching: ({ data, now }) => <div className="dash-panels"><div className="b"><Playing now={now} /></div>{data.busy && <section className="dash-box a"><h2>How busy the app was</h2><Busy busy={data.busy} now={data.at} /></section>}</div>
};

/** From accounts to the screen, one step at a time: where it goes wrong shows on the way. */
export default function Chain({ data, now, onList }) {
  const [open, setOpen] = useState('accounts');
  const { accounts: a, guide } = data;
  const { live, next } = split(data.games);
  const failed = guide?.guides.filter((g) => g.failed).length || 0;
  const errors = now ? now.server.errors : 0;
  const steps = [
    { id: 'accounts', name: 'Accounts', n: num(usable(data)), of: `of ${num(a.total)} work`, state: a.states.bad + a.states.over ? 'part' : 'good', say: a.states.bad + a.states.over ? `${num(a.states.over)} expired, ${num(a.states.bad)} failed` : 'All fine' },
    { id: 'channels', name: 'Channels', n: short(a.channels.total), of: 'in your accounts', state: a.channels.total ? 'good' : 'none', say: `${short(a.channels.hd)} in HD, ${short(a.channels.uhd)} in 4K` },
    { id: 'guide', name: 'TV guide', n: guide ? num(guide.channels) : '–', of: 'channels with listings', state: !guide ? 'none' : failed ? 'part' : 'good', say: failed ? `${some(failed, 'guide')} couldn’t be updated` : guide ? `All ${num(guide.guides.length)} guides are fine` : 'Couldn’t be read' },
    { id: 'games', name: 'Games', n: num(live.length + next.length), of: live.length ? `today, ${num(live.length)} on now` : 'still to come', state: data.games ? 'good' : 'none', say: next.length ? `Next at ${clock(next[0].at)}` : 'No more today' },
    { id: 'watching', name: 'Watching', n: now ? num(now.playing.length) : '–', of: now?.playing.length === 1 ? 'stream playing' : 'streams playing', state: now ? 'good' : 'none', say: now ? (errors ? `${some(errors, 'failed request')} since the start` : 'No failed requests') : 'Asking…' }
  ];
  const Deep = DEEP[open];
  return (
    <>
      <ol className="dash-chain">{steps.map((s, i) => (
        <li key={s.id}><button type="button" className="dash-box" aria-pressed={open === s.id} onClick={() => setOpen(s.id)}><h2>{s.name}</h2><span className="dash-big">{s.n}</span><span className="soft">{s.of}</span><span className="say"><Dot state={s.state} />{s.say}</span></button>
          {i < steps.length - 1 && <i className={`s-${s.state}`} aria-hidden="true" />}
        </li>
      ))}</ol>
      <Deep data={data} now={now} onList={onList} />
      <Needs data={data} onList={onList} />
    </>
  );
}
