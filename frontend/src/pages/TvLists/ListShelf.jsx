import React, { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { Feeds, Icon, Loading, Logo, SaveField, Sure } from './parts';
import { groups } from './order';
import { useDragRows } from './useDragRows';
import ListGuide from './ListGuide';
import './ListGuide.css';

const FIND_FROM = 25; // a shorter list is seen at a glance
const VIEW_KEY = 'tvLists.view';
const viewBefore = () => { try { return localStorage.getItem(VIEW_KEY) === 'edit' ? 'edit' : 'guide'; } catch { return 'guide'; } };

const Row = React.memo(function Row({ c, open, onEdit, onRemove, onStep }) {
  return (
    <li className={`tvl-r${open ? ' open' : ''}`} data-id={c.id}>
      <button type="button" className="tvl-grip" data-grip aria-label={`Move ${c.name}: drag, or press the up and down arrows`}
        onKeyDown={(e) => { const by = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (by) { e.preventDefault(); onStep(c.id, by); } }}><Icon name="grip" /></button>
      <span className="tvl-no">{c.number}</span>
      <button type="button" className="tvl-open" onClick={() => onEdit(c.id)} aria-label={`Edit ${c.name}`}>
        <Logo src={c.logo} name={c.name} />
        <span className="tvl-t"><b>{c.name}</b><small>{c.now?.title || (c.guide === 'placeholder' ? 'No guide' : 'No listings')}</small></span>
        <Feeds n={c.feed_count} />
      </button>
      <button type="button" className="tvl-ib tvl-rm" onClick={() => onRemove(c.id)} aria-label={`Remove ${c.name}`}><Icon name="x" /></button>
    </li>
  );
});

function Heading({ group, first, last, on }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <div className="tvl-g edit" data-cat={group.name}>
        <SaveField label="Category name" value={group.name} maxLength={60} autoFocus onSave={(to) => { setEditing(false); on.rename(group.name, to); }} />
        <Sure ask={`Remove ${group.items.length} channel${group.items.length === 1 ? '' : 's'}?`} onYes={() => on.removeAll(group.items.map((c) => c.id))}>Remove all</Sure>
        <button type="button" className="tvl-b s" onClick={() => setEditing(false)}>Done</button>
      </div>
    );
  }
  return (
    <div className="tvl-g" data-cat={group.name}>
      <h3>{group.name}</h3>
      <button type="button" className="tvl-ib" disabled={first} onClick={() => on.stepCategory(group.name, -1)} aria-label={`Move ${group.name} up`}><Icon name="up" /></button>
      <button type="button" className="tvl-ib" disabled={last} onClick={() => on.stepCategory(group.name, 1)} aria-label={`Move ${group.name} down`}><Icon name="down" /></button>
      <button type="button" className="tvl-b s" onClick={() => setEditing(true)} aria-label={`Edit category ${group.name}`}>Edit</button>
    </div>
  );
}

/** Right: the open list, as the TV's guide shows it, or as rows to order and remove. */
export default function ListShelf({ list, channels, editing, on, onSettings, onAddFirst }) {
  const box = useRef(null);
  const [view, setView] = useState(viewBefore);
  const look = (v) => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage blocked */ } };
  const guide = view === 'guide' && channels?.length > 0;
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim().toLowerCase());
  useDragRows(box, on.drop);
  const all = useMemo(() => groups(channels || []), [channels]);
  const shown = useMemo(() => (query ? all.map((g) => ({ ...g, items: g.items.filter((c) => c.name.toLowerCase().includes(query)) })).filter((g) => g.items.length) : all), [all, query]);
  const removeOne = useCallback((id) => on.remove([id]), [on]);
  const place = (name) => all.findIndex((g) => g.name === name);

  return (
    <section className="tvl-col tvl-list" aria-label={list.name}>
      <div className="tvl-hd">
        <h2>{list.name}</h2>
        {channels?.length >= FIND_FROM && (
          <label className="tvl-search slim"><Icon name="search" /><input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Find in this list" aria-label="Find in this list" /></label>
        )}
        {channels?.length > 0 && (
          <div className="tvl-view" role="group" aria-label="Show this list as">
            <button type="button" aria-pressed={guide} onClick={() => look('guide')}>TV guide</button>
            <button type="button" aria-pressed={!guide} onClick={() => look('edit')}>Edit</button>
          </div>
        )}
        <button type="button" className="tvl-b" onClick={onSettings}><Icon name="sliders" /> List settings</button>
      </div>
      {guide && <ListGuide list={list} channels={channels} shown={shown} editing={editing} onEdit={on.edit} />}
      <div className={guide ? 'tvl-find' : 'tvl-sc'} ref={box}>
        {!channels && <Loading label="Loading the list" />}
        {channels && !channels.length && (
          <div className="tvl-empty">
            <p>Nothing here yet. Add single channels, or a whole category at once.</p>
            <button type="button" className="tvl-b tvl-phone" onClick={onAddFirst}><Icon name="plus" /> Add channels</button>
          </div>
        )}
        {!guide && shown.map((g) => (
          <section key={g.name}>
            <Heading group={{ ...g, items: all[place(g.name)].items }} first={place(g.name) === 0} last={place(g.name) === all.length - 1} on={on} />
            <ul>{g.items.map((c) => <Row key={c.id} c={c} open={c.id === editing} onEdit={on.edit} onRemove={removeOne} onStep={on.step} />)}</ul>
          </section>
        ))}
        {query && !shown.length && <p className="tvl-note">No channel by that name in this list.</p>}
      </div>
    </section>
  );
}
