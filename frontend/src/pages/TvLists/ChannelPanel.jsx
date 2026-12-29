import React, { useCallback, useEffect, useMemo, useState } from 'react';
import api, { errorText } from './api';
import { Icon, Logo, Panel, SaveField } from './parts';
import { useFeedSearch } from './useFeedSearch';

const SHOWN = 6;
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const ref = (f) => ({ sourceId: Number(f.sourceId), id: f.id });
const same = (a, b) => Number(a.sourceId) === Number(b.sourceId) && a.id === b.id;

function GuideSearch({ start, onPick, onClose }) {
  const [text, setText] = useState(start);
  const [found, setFound] = useState({ rows: null });
  useEffect(() => {
    if (text.trim().length < 2) { setFound({ rows: null }); return undefined; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      api.guideSearch(text.trim(), ctrl.signal).then((r) => setFound({ rows: (r.results || []).slice(0, 30) }))
        .catch((e) => { if (!ctrl.signal.aborted) setFound({ rows: null, error: errorText(e) }); });
    }, 350);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [text]);
  return (
    <div className="tvl-pick">
      <label className="tvl-search slim"><Icon name="search" /><input type="search" autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label="Search guide channels" /></label>
      {found.error && <p className="tvl-note bad" role="alert">Search failed: {found.error}</p>}
      {found.rows && !found.rows.length && <p className="tvl-note">No guide channel by that name.</p>}
      <ul>
        {found.rows?.map((g) => (
          <li key={`${g.source_id}|${g.id}`}>
            <button type="button" onClick={() => onPick(g)}><b>{g.name || g.id}</b><small>{g.currentProgram?.title || g.id}</small></button>
          </li>
        ))}
      </ul>
      <button type="button" className="tvl-b s" onClick={onClose}>Cancel</button>
    </div>
  );
}

function FeedSearch({ start, sourceIds, chosen, onPick, onClose }) {
  const [text, setText] = useState(start);
  const found = useFeedSearch(text, sourceIds);
  return (
    <div className="tvl-pick">
      <label className="tvl-search slim"><Icon name="search" /><input type="search" autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label="Search feeds" /></label>
      {found.state === 'loading' && !found.rows.length && <p className="tvl-note" role="status">Searching your accounts</p>}
      {found.state === 'failed' && <p className="tvl-note bad" role="alert">Search failed: {found.error}</p>}
      {found.state === 'done' && !found.rows.length && <p className="tvl-note">No feed by that name.</p>}
      <ul>
        {found.rows.map((f) => (
          <li key={`${f.sourceId}|${f.id}`}>
            <button type="button" disabled={chosen.some((c) => same(c, f))} onClick={() => onPick(f)}>
              <b>{f.name}</b><small>{f.sourceName}{f.feedStatus === 'failed' ? ', failed last test' : ''}</small>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="tvl-b s" onClick={onClose}>Done</button>
    </div>
  );
}

/** One channel of a list: what the TV calls it, where it sits, its guide and what it plays from. */
export default function ChannelPanel({ list, channel: c, channels, onSave, onNumber, onRemove, onClose }) {
  const [feeds, setFeeds] = useState(null);
  const [failed, setFailed] = useState(null);
  const [picking, setPicking] = useState(null); // 'guide' | 'feed'
  const [all, setAll] = useState(false);
  const { id } = c;

  const load = useCallback(() => api.feeds(list.id, id).then((r) => { setFeeds(r.feeds); setFailed(null); }, (e) => setFailed(errorText(e))), [list.id, id]);
  useEffect(() => { let gone = false; setFeeds(null); setPicking(null); setAll(false); if (!gone) load(); return () => { gone = true; }; }, [load]);
  const save = async (changes, shown) => { await onSave(id, changes, shown); if ('feeds' in changes || 'onlyChosen' in changes || 'epgChannelId' in changes) load(); };

  const own = useMemo(() => channels.filter((x) => x.category === c.category), [channels, c.category]);
  const categories = useMemo(() => [...new Set(channels.map((x) => x.category))], [channels]);
  const setChosen = (next) => save({ feeds: next.map(ref) }, { feeds: next.map(ref) });

  return (
    <Panel title="Edit channel" onClose={onClose}>
      <div className="tvl-who"><Logo src={c.logo} name={c.name} /><div className="tvl-t"><b>{c.name}</b><small>Number {c.number} in {list.name}</small></div></div>
      <SaveField label="Name on the TV" value={c.name} maxLength={120} onSave={(name) => save({ name }, { name })} />
      <div className="tvl-pair">
        <SaveField label="Category" value={c.category} maxLength={60} list="tvl-categories" onSave={(category) => save({ category })} />
        <SaveField label="Number" value={c.number} type="number" inputMode="numeric" min={own[0]?.number} max={own.at(-1)?.number}
          onSave={(n) => { if (Number(n)) onNumber(id, Number(n)); }} />
      </div>
      <datalist id="tvl-categories">{categories.map((x) => <option key={x} value={x} />)}</datalist>
      <p className="tvl-note">{c.category} holds numbers {own[0]?.number} to {own.at(-1)?.number}. Type a new category to start one.</p>
      <SaveField label="Logo address" value={c.own_logo} type="url" optional placeholder={c.logo ? 'Using the Guide’s logo' : 'https://'} onSave={(logo) => save({ logo })} />

      <h3>Guide</h3>
      {c.now ? <p className="tvl-line"><b>{c.now.title}</b><small>{c.next ? `${time(c.next.start)} ${c.next.title}` : `Until ${time(c.now.stop)}`}</small></p>
        : <p className="tvl-note">{c.guide === 'placeholder' ? 'No guide picked. The TV shows the channel’s name instead of listings.' : 'The guide picked has no listings right now.'}</p>}
      {picking === 'guide'
        ? <GuideSearch start={c.guide_name || c.name} onClose={() => setPicking(null)} onPick={(g) => { setPicking(null); save({ epgSourceId: g.source_id, epgChannelId: g.id }); }} />
        : <div className="tvl-row">
          <button type="button" className="tvl-b s" onClick={() => setPicking('guide')}>{c.epg_channel_id ? 'Change guide' : 'Pick a guide'}</button>
          {c.epg_channel_id && <button type="button" className="tvl-b s" onClick={() => save({ epgChannelId: null })}>No guide</button>}
        </div>}

      <h3>Plays from</h3>
      <p className="tvl-note">Tried from the top. If one gives no picture, the TV gets the next.</p>
      {failed && <p className="tvl-note bad" role="alert">Couldn't load its feeds: {failed}</p>}
      {feeds && !feeds.length && <p className="tvl-note bad">Nothing can play this channel. Add a feed below.</p>}
      <ol className="tvl-feedlist">
        {(all ? feeds : feeds?.slice(0, SHOWN))?.map((f) => (
          <li key={`${f.sourceId}|${f.id}`}>
            <span className="tvl-t"><b>{f.name}</b><small>{f.account}{f.chosen ? ', your pick' : ''}{f.resting ? ', failed just now' : ''}</small></span>
            {f.chosen
              ? <button type="button" className="tvl-ib" onClick={() => setChosen(c.feeds.filter((x) => !same(x, f)))} aria-label={`Stop preferring ${f.name} on ${f.account}`}><Icon name="x" /></button>
              : <button type="button" className="tvl-b s" onClick={() => setChosen([f, ...c.feeds])}>Use first</button>}
          </li>
        ))}
      </ol>
      {feeds?.length > SHOWN && <button type="button" className="tvl-b s" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${feeds.length}`}</button>}
      {picking === 'feed'
        ? <FeedSearch start={c.name} sourceIds={list.source_ids} chosen={c.feeds} onClose={() => setPicking(null)} onPick={(f) => setChosen([...c.feeds, f])} />
        : <button type="button" className="tvl-b s" onClick={() => setPicking('feed')}><Icon name="plus" /> Add a feed</button>}
      {c.feeds.length > 0 && c.epg_channel_id && (
        <label className="tvl-check"><input type="checkbox" checked={c.only_chosen} onChange={(e) => save({ onlyChosen: e.target.checked }, { only_chosen: e.target.checked })} /> Only play from my picks</label>
      )}
      <div className="tvl-foot"><button type="button" className="tvl-b" onClick={() => onRemove(id)}>Remove from this list</button></div>
    </Panel>
  );
}
