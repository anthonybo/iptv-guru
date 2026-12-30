import React, { useEffect, useRef } from 'react';
import { useAppContext } from '../../contexts/AppContext';
import { leave } from '../../utils/handOff';
import { Dot } from './bits';
import { DAY, ago, day, nameOf, some } from './say';
import { useAccounts } from './useDashboard';

const TITLES = { soon: 'Expire this week', refused: 'Couldn’t be updated' };
// Only where My IPTVs' own filter means the same: its "working" and "failing" are about updating, not about channels that play.
const BUCKET = { over: 'expired', refused: 'failing' };

function choose(accounts, { list, server }, now) {
  if (server) return accounts.filter((a) => a.server === server);
  if (list === 'soon') return accounts.filter((a) => a.ends > now && a.ends <= now + 7 * DAY).sort((a, b) => a.ends - b.ends);
  if (list === 'refused') return accounts.filter((a) => a.refused && a.state !== 'over');
  return accounts.filter((a) => a.state === list).sort((a, b) => (list === 'over' ? b.ends - a.ends : 0));
}

/** The accounts behind a number, over the page so the place on it is kept. */
export default function AccountSheet({ what, now, onClose }) {
  const box = useRef(null);
  const { setActiveTab } = useAppContext();
  const { data, error } = useAccounts();
  useEffect(() => { box.current.showModal(); }, []);
  const shown = data ? choose(data, what, now) : [];
  const line = (a) => [a.ends && `${a.ends <= now ? 'Ended' : 'Until'} ${day(a.ends)}`, a.tested ? `${a.passed} of ${a.tested} channels played${a.testedAt ? `, ${ago(a.testedAt, now)}` : ''}` : '', what.list === 'refused' && a.updatedAt && `Last updated ${ago(a.updatedAt, now)}`].filter(Boolean).join('. ');
  const open = () => { if (BUCKET[what.list]) leave('accounts', BUCKET[what.list]); setActiveTab('myiptvs'); };
  return (
    <dialog className="dash-sheet" ref={box} onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }} aria-labelledby="dash-sheet-title">
      <div>
        <header><div><h2 id="dash-sheet-title">{what.server || TITLES[what.list] || nameOf(what.list)}</h2><p className="soft">{data ? some(shown.length, 'account') : error ? `The accounts couldn’t be read: ${error}` : 'Loading accounts…'}</p></div><button type="button" onClick={() => box.current.close()}>Close</button></header>
        <ul>{shown.map((a) => <li key={a.id}><Dot state={a.state} /><span>{a.name || a.server}<small>{[a.name && a.server !== what.server ? a.server : '', nameOf(a.state)].filter(Boolean).join(', ')}</small><small>{line(a)}</small></span><span className="soft">{some(a.channels, 'channel')}</span></li>)}</ul>
        <footer><button type="button" className="dash-btn" onClick={open}>Open My IPTVs</button></footer>
      </div>
    </dialog>
  );
}
