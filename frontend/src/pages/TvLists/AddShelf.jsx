import React, { useDeferredValue, useMemo, useState } from 'react';
import { Feeds, Icon, Logo } from './parts';
import { groups } from './order';
import { useFeedSearch } from './useFeedSearch';

const feedKey = (f) => `${f.sourceId}|${f.id}`;

const Row = React.memo(function Row({ item, added, onAdd }) {
  return (
    <li className={`tvl-r${added ? ' in' : ''}`}>
      <Logo src={item.logo} name={item.name} />
      <div className="tvl-t"><b>{item.name}</b><small>{item.sub ?? item.now ?? 'No listings'}</small></div>
      {item.feed_count !== undefined && <Feeds n={item.feed_count} />}
      {item.failed && <span className="tvl-feeds few">Failed last test</span>}
      {added
        ? <span className="tvl-added" title="In this list"><Icon name="check" /><span className="tvl-sr">In this list</span></span>
        : <button type="button" className="tvl-add" onClick={() => onAdd([item])} aria-label={`Add ${item.name}`}><Icon name="plus" /></button>}
    </li>
  );
});

/** Left: everything that can be added. The Guide's channels first, then any feed that matches the search. */
export default function AddShelf({ available, channels, sourceIds, onAdd }) {
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim().toLowerCase());
  const found = useFeedSearch(text, sourceIds);

  const have = useMemo(() => new Set((channels || []).flatMap((c) => [`${c.epg_source_id}|${c.epg_channel_id}`, ...c.feeds.map(feedKey)])), [channels]);
  const shown = useMemo(() => groups((available || []).filter((c) => !query || c.name.toLowerCase().includes(query) || c.now?.toLowerCase().includes(query))), [available, query]);
  const feeds = useMemo(() => found.rows.map((r) => ({
    key: feedKey(r), name: r.name, logo: r.logo, sub: r.sourceName, failed: r.feedStatus === 'failed',
    category: r.groupTitle, feeds: [{ sourceId: r.sourceId, id: r.id }]
  })), [found.rows]);

  return (
    <section className="tvl-col tvl-from" aria-label="Channels to add">
      <div className="tvl-hd">
        <label className="tvl-search">
          <Icon name="search" />
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search channels to add"
            placeholder={available ? `Search ${available.length.toLocaleString()} channels, or any feed` : 'Search channels, or any feed'} />
        </label>
      </div>
      <div className="tvl-sc">
        {!available && <Loading label="Loading channels" />}
        {shown.map((g) => {
          const left = channels ? g.items.filter((c) => !have.has(c.key)) : [];
          return (
            <section key={g.name}>
              <div className="tvl-g"><h3>{g.name}</h3>
                {left.length ? <button type="button" className="tvl-b s" onClick={() => onAdd(left)}>Add all {left.length}</button> : channels && <small>All in the list</small>}
              </div>
              <ul>{g.items.map((c) => <Row key={c.key} item={c} added={have.has(c.key)} onAdd={onAdd} />)}</ul>
            </section>
          );
        })}
        {available && !shown.length && <p className="tvl-note">{query ? 'No Guide channel by that name.' : 'Your Guide has no channels yet. Search above for any feed of your accounts.'}</p>}
        {found.state !== 'idle' && (
          <section>
            <div className="tvl-g"><h3>Feeds on your accounts</h3></div>
            {found.state === 'loading' && !feeds.length && <Loading label="Searching your accounts" />}
            {found.state === 'failed' && <p className="tvl-note bad" role="alert">Couldn't search your accounts: {found.error}</p>}
            {found.state === 'done' && !feeds.length && <p className="tvl-note">No feed by that name.</p>}
            <ul>{feeds.map((f) => <Row key={f.key} item={f} added={have.has(f.key)} onAdd={onAdd} />)}</ul>
          </section>
        )}
      </div>
    </section>
  );
}

export const Loading = ({ label }) => (
  <div className="tvl-loading" role="status" aria-label={label}>{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} />)}</div>
);
