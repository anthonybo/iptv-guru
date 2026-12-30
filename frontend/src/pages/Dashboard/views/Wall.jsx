import React, { useMemo, useState } from 'react';
import { Dot, Games, Needs, Playing } from '../bits';
import { DAY, STATES, day, nameOf, num, some } from '../say';
import { useAccounts } from '../useDashboard';

const ORDER = STATES.map(([id]) => id);
const tip = (a, now) => [a.name || a.server, a.tested ? `${nameOf(a.state)}, ${a.passed} of ${a.tested} played` : nameOf(a.state), some(a.channels, 'channel'), a.ends && `${a.ends <= now ? 'Ended' : 'Until'} ${day(a.ends)}`].filter(Boolean).join('\n');

/** Every account is a square, with the others of its provider. */
export default function Wall({ data, now, onList }) {
  const { data: accounts, error } = useAccounts();
  const [only, setOnly] = useState(null);
  const at = data.at;
  const servers = useMemo(() => {
    const by = new Map();
    for (const a of accounts || []) by.set(a.server, [...(by.get(a.server) || []), a]);
    return [...by].map(([name, list]) => ({ name, list: list.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state)) })).sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name));
  }, [accounts]);
  const shows = (a) => !only || (only === 'soon' ? a.ends > at && a.ends <= at + 7 * DAY : a.state === only);
  const chip = (id, name, n) => <button key={id} type="button" aria-pressed={only === id} disabled={!n} onClick={() => setOnly(only === id ? null : id)}>{id !== 'soon' && <Dot state={id} />}{name} <b>{num(n)}</b></button>;
  return (
    <div className="dash-wall">
      <section aria-label="Every account">
        <div className="dash-chips" role="group" aria-label="Show only">{STATES.map(([s, name]) => chip(s, name, data.accounts.states[s]))}{chip('soon', 'Expires this week', data.accounts.soon)}</div>
        {!accounts && <p className={error ? '' : 'load-late soft'} role="status">{error ? `The accounts couldn’t be read: ${error}` : 'Loading accounts…'}</p>}
        <ul className="dash-servers-wall">{servers.map(({ name, list }) => (
          <li key={name} className={list.length > 30 ? 'wide' : ''}><button type="button" onClick={() => onList({ server: name })} aria-label={`${name}, ${some(list.length, 'account')}`}><span>{name}</span>
            <span className="squares">{list.map((a) => <i key={a.id} className={`s-${a.state}${shows(a) ? '' : ' dim'}`} data-tip={tip(a, at)} />)}</span></button></li>
        ))}</ul>
      </section>
      <aside className="dash-col"><Needs data={data} onList={onList} /><Playing now={now} /><Games games={data.games} max={4} /></aside>
    </div>
  );
}
