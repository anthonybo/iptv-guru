import React, { useState } from 'react';
import { Loading } from '../TvLists/parts';
import { useGuides } from './useGuides';
import AddGuide from './AddGuide';
import YourGuides from './YourGuides';
import { doing } from './say';
import '../TvLists/TvLists.css';
import './Guides.css';

/** EPG: where the TV listings come from. Guides to add on the left, yours on the right. */
export default function Guides() {
  const g = useGuides();
  const [side, setSide] = useState('list'); // a phone shows one shelf at a time
  const [fresh, setFresh] = useState(null);
  if (!g.data) {
    return (
      <div className="tvl"><h1 className="tvl-sr">TV guides</h1>
        {g.error ? <div className="tvl-start" role="alert"><h2>Couldn&apos;t load your guides</h2><p>{g.error}</p><button type="button" className="tvl-b" onClick={g.load}>Try again</button></div> : <div className="tvl-sc"><Loading label="Loading your guides" /></div>}
      </div>
    );
  }
  const { sources, options, sync } = g.data;
  const mine = sources.filter((s) => s.enabled || s.off);
  const now = doing(sync?.running, mine);
  const add = async (url, title, name) => { const made = await g.add(url, title, name); if (made) { setFresh({ id: made.id, title: name || title }); setSide('list'); } return made; };
  return (
    <div className="tvl gd"><h1 className="tvl-sr">TV guides</h1>
      <div className="tvl-side" role="group" aria-label="Show">
        <button type="button" aria-pressed={side === 'list'} onClick={() => setSide('list')}>Your guides</button>
        <button type="button" aria-pressed={side === 'add'} onClick={() => setSide('add')}>Add a guide</button>
      </div>
      <div className={`tvl-two show-${side}`}>
        <AddGuide options={options} onAdd={add} />
        <YourGuides guides={mine} now={now} sync={sync} on={g} fresh={fresh} onSeen={() => setFresh(null)} />
      </div>
    </div>
  );
}
