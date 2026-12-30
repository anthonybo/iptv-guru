import React, { useEffect, useRef, useState } from 'react';
import { Chips, Icon, SaveField, Sure } from '../TvLists/parts';
import { Bar, Flag, Logos, Switch, Week } from './bits';
import { ago, channels, count, from, history, size } from './say';

const HARDLY = 5; // of your channels, or fewer

function Facts({ g, runs, busy, on }) {
  const past = history(runs, g);
  return (
    <div className="gd-more">
      <dl>
        <div><dt>In the Guide</dt><dd>{channels(g.inGuide)}</dd></div>
        <div><dt>Channels in the file</dt><dd>{count(g.channels)}</dd></div>
        <div><dt>Listings kept</dt><dd>{count(g.programs)}</dd></div>
        <div><dt>Updated</dt><dd>{ago(g.loadedAt)}</dd></div>
        <div><dt>Checked</dt><dd>{ago(g.checkedAt)}</dd></div>
        <div><dt>File size</dt><dd>{size(g.bytes)}</dd></div>
      </dl>
      {past.length > 0 && <div className="gd-past"><h3>Last updates</h3><ul>{past.map((p) => <li key={p.at} className={p.ok ? '' : 'bad'}><span>{ago(p.at)}</span>{p.text}</li>)}</ul></div>}
      {!g.builtIn && <SaveField label="Name" value={g.title} maxLength={120} onSave={(name) => on.rename(g, name)} />}
      <p className="gd-url">{g.url}</p>
      <div className="tvl-row">
        {g.enabled && <button type="button" className="tvl-b s" disabled={busy} onClick={() => on.update(g.id)}>Update now</button>}
        <Sure ask="Remove it and its listings?" onYes={() => on.remove(g)}>Remove</Sure>
      </div>
    </div>
  );
}

function Guide({ g, now, runs, on, fresh }) {
  const [open, setOpen] = useState(false);
  const mine = now?.id === g.id;
  const row = useRef(null);
  useEffect(() => { if (fresh) row.current?.scrollIntoView?.({ block: 'nearest' }); }, [fresh]);
  const waiting = g.enabled && !g.loadedAt && !g.error;
  return (
    <li ref={row} className={`gd-g${g.enabled ? '' : ' off'}${fresh ? ' fresh' : ''}`}>
      <div className="gd-top">
        <button type="button" className="gd-name" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Flag country={g.country} icon={g.builtIn ? 'tv' : 'link'} />
          <span className="tvl-t"><b>{g.title}</b><small>{from(g.url)}{g.addedAt && `, added ${ago(g.addedAt)}`}</small></span>
          {g.enabled && g.used != null && <span className="gd-num"><b>{count(g.used)}</b> of your channels</span>}
          <Icon name={open ? 'up' : 'down'} />
        </button>
        <Switch on={g.enabled} label={`Use ${g.title}`} onTurn={(to) => on.turn(g, to)} />
      </div>
      {g.enabled && !waiting && <div className="gd-line"><Logos logos={g.logos} /><Week end={g.until} /></div>}
      {!g.enabled && <p className="gd-line gd-say">Off. Its channels use your other guides where they can.</p>}
      {mine ? <div className="gd-line gd-now" role="status"><span>{now.text.replace(` ${g.title}`, ' it now')}</span></div>
        : waiting && <p className="gd-line gd-say" role="status">{now ? 'Next, after the update that is running now' : 'Loading starts in a moment'}</p>}
      {g.enabled && g.error && <p className="gd-line gd-say bad">Last update failed {ago(g.errorAt)}: {g.error}{g.loadedAt && '. The listings from before are still in use'}</p>}
      {!open && g.addedAt && <div className="gd-line gd-rm"><Sure ask="Remove it and its listings?" onYes={() => on.remove(g)}>Remove</Sure></div>}
      {open && <Facts g={g} runs={runs} busy={!!now} on={on} />}
    </li>
  );
}

const SORTS = {
  'Most used': (a, b) => (b.enabled - a.enabled) || (a.used == null) - (b.used == null) || b.used - a.used,
  'Newest first': (a, b) => new Date(b.addedAt || 0) - new Date(a.addedAt || 0) || SORTS['Most used'](a, b),
};

/** The right shelf: the guides in use. One just added is on top, and can be taken back. */
export default function YourGuides({ guides, now, sync, on, fresh, onSeen }) {
  const [sort, setSort] = useState('Most used');
  const isNew = (g) => g.id === fresh?.id;
  const sorted = [...guides].sort((a, b) => isNew(b) - isNew(a) || SORTS[sort](a, b));
  const added = guides.find(isNew);
  const hardly = sort !== 'Most used' ? [] : sorted.filter((g) => g.enabled && g.loadedAt && !g.error && g.used != null && g.used <= HARDLY && !isNew(g));
  const rest = sorted.filter((g) => !hardly.includes(g));
  const row = (g) => <Guide key={g.id} g={g} now={now} runs={sync?.runs} on={on} fresh={isNew(g)} />;
  return (
    <section className="tvl-col tvl-list" aria-label="Your guides">
      <div className="tvl-hd"><h2>Your guides</h2>
        {!now && <span className="tvl-note">Checked {ago(sync?.lastCheckedAt)}</span>}
        <button type="button" className="tvl-b" disabled={!!now} onClick={() => on.update()}>{now ? <><i className="tvl-spin" /> Updating</> : 'Update all'}</button>
      </div>
      {now && <div className="gd-run" role="status"><span>{now.text}</span><Bar done={now.done > 0 ? now.done : null} /></div>}
      {added && <div className="gd-added" role="status"><span><b>{fresh.title}</b> was added to your guides</span><button type="button" className="tvl-b s" onClick={() => { onSeen(); on.remove(added); }}>Undo</button><button type="button" className="tvl-ib" aria-label="Close" onClick={onSeen}><Icon name="x" /></button></div>}
      <div className="tvl-sc gd-pad">
        {guides.length > 1 && <Chips label="Sort by" options={Object.keys(SORTS)} value={sort} onPick={setSort} />}
        {rest.length ? <ul>{rest.map(row)}</ul> : !hardly.length && <div className="tvl-empty"><p>No guides yet. Add one, and its listings show up in the Guide and on your TV lists.</p></div>}
        {hardly.length > 0 && <><h3 className="gd-hardly">Hardly used</h3><p className="tvl-note">Few of your channels use these. Removing one makes updates quicker.</p><ul>{hardly.map(row)}</ul></>}
      </div>
    </section>
  );
}
