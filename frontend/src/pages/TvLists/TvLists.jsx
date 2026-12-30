import React, { useCallback, useMemo, useState } from 'react';
import { showToast } from '../../components/Toast';
import api, { errorText } from './api';
import { moveTo, setNumber, step, stepCategory } from './order';
import { useTvLists } from './useTvLists';
import AddShelf from './AddShelf';
import ListShelf from './ListShelf';
import StartScreen from './StartScreen';
import ChannelPanel from './ChannelPanel';
import { NewListForm, SettingsPanel } from './ListPanels';
import { WatchPanel } from './WatchPanel';
import { TvServerPanel } from './TvServerPanel';
import { Icon, Loading, Panel } from './parts';
import './TvLists.css';

const ids = (channels) => channels.map((c) => c.id);

/** TV Lists: the user's own channel lists, each with its own logins for TV apps. */
export default function TvLists({ sources = [], sessionId }) {
  const t = useTvLists();
  const { list, channels, change, loadLists, loadAvailable, openId, setOpenId } = t;
  const [panel, setPanel] = useState(null); // { is: 'channel' | 'watch' | 'server' | 'settings' | 'new', id?, copyFrom? }
  const [side, setSide] = useState('list'); // a phone shows one shelf at a time
  const close = useCallback(() => setPanel(null), []);

  const reload = useCallback(() => loadLists(), [loadLists]);

  const add = useCallback(async (items) => {
    const out = await change((id) => api.add(id, items.map((i) => (i.sourceId !== undefined ? { name: i.name, logo: i.logo, category: i.category, feeds: i.feeds } : { key: i.key, feeds: i.feeds }))));
    if (out) showToast(out.added === 1 ? `${items[0].name} added` : `${out.added} channels added`);
  }, [change]);

  const reorder = useCallback((move, id) => {
    const categoryIn = (rows) => rows.find((c) => c.id === id)?.category;
    change((listId, now, before) => api.order(listId, ids(now), categoryIn(now) !== categoryIn(before) ? { id, category: categoryIn(now) } : undefined), move);
  }, [change]);

  const on = useMemo(() => ({
    drop: (id, where) => reorder((all) => moveTo(all, id, where), id),
    step: (id, by) => reorder((all) => step(all, id, by), id),
    stepCategory: (name, by) => reorder((all) => stepCategory(all, name, by)),
    rename: (from, to) => change((id) => api.category(id, { from, to }), (all) => all.map((c) => (c.category === from ? { ...c, category: to } : c))),
    remove: (gone) => { setPanel((p) => (p?.is === 'channel' && gone.includes(p.id) ? null : p)); return change((id) => api.removeChannels(id, gone), (all) => all.filter((c) => !gone.includes(c.id))); },
    removeAll: (gone) => on.remove(gone),
    edit: (id) => setPanel({ is: 'channel', id }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [change, reorder]);

  const attempt = async (work, done) => { try { const r = await work(); await done(r); return true; } catch (e) { showToast(errorText(e), 'error'); return false; } };
  const create = (wanted) => attempt(() => api.create(wanted), async (made) => { await loadLists(made.id); close(); });
  const bringOver = () => attempt(() => api.bringOver(), async (r) => {
    await loadLists(r.listId);
    showToast(`${r.added} channels brought over${r.missing.length ? `, ${r.missing.length} no longer exist` : ''}`);
  });
  const updateList = (changes) => attempt(() => api.update(list.id, changes), async () => { await loadLists(); if ('sourceIds' in changes) { t.retry(); loadAvailable(list.id); } });

  if (!t.lists) {
    return (
      <div className="tvl"><h1 className="tvl-sr">TV Lists</h1>
        {t.error ? <Problem text={t.error} onRetry={t.retry} /> : <div className="tvl-sc"><Loading label="Loading your lists" /></div>}
      </div>
    );
  }
  if (!t.lists.length) {
    return (
      <div className="tvl"><StartScreen onCreate={create} oldLogin={t.oldLogin} onBringOver={bringOver} /></div>
    );
  }

  const editing = panel?.is === 'channel' ? channels?.find((c) => c.id === panel.id) : null;
  return (
    <div className="tvl">
      <h1 className="tvl-sr">TV Lists</h1>
      <header className="tvl-tabs">
        <nav aria-label="Your lists">
          {t.lists.map((l) => (
            <button key={l.id} type="button" className={`tvl-tab${l.id === openId ? ' on' : ''}`} aria-current={l.id === openId || undefined} onClick={() => { setOpenId(l.id); close(); }}>
              {l.name}<b>{l.id === openId && channels ? channels.length : l.channel_count}</b>
            </button>
          ))}
          <button type="button" className="tvl-tab" onClick={() => setPanel({ is: 'new' })}><Icon name="plus" /> New list</button>
        </nav>
        <button type="button" className="tvl-b" onClick={() => setPanel(panel?.is === 'server' ? null : { is: 'server' })}><Icon name="server" /> TV server</button>
        <button type="button" className="tvl-b go" onClick={() => setPanel(panel?.is === 'watch' ? null : { is: 'watch' })}><Icon name="tv" /> Watch on a TV</button>
      </header>
      {t.oldLogin && <p className="tvl-old bar">You have a TV login from before. <button type="button" className="tvl-b s" onClick={bringOver}>Bring it over</button></p>}
      <div className="tvl-side" role="group" aria-label="Show">
        <button type="button" aria-pressed={side === 'list'} onClick={() => setSide('list')}>This list</button>
        <button type="button" aria-pressed={side === 'add'} onClick={() => setSide('add')}>Add channels</button>
      </div>
      {t.problem && !channels ? <Problem text={t.problem} onRetry={t.retry} /> : list && (
        <div className={`tvl-two show-${side}${panel ? ' with-panel' : ''}`}>
          <AddShelf key={`a${list.id}`} listId={list.id} available={t.available} channels={channels} sourceIds={list.source_ids} sessionId={sessionId} onAdd={add} onRetry={() => loadAvailable(list.id)} />
          <ListShelf key={`l${list.id}`} list={list} channels={channels} editing={editing?.id} on={on}
            onSettings={() => setPanel({ is: 'settings' })} onAddFirst={() => setSide('add')} />
          {editing && <ChannelPanel key={editing.id} list={list} channel={editing} channels={channels} onClose={close}
            onSave={(id, changes, shown) => change((listId) => api.channel(listId, id, changes), shown && ((all) => all.map((c) => (c.id === id ? { ...c, ...shown } : c))))}
            onNumber={(id, n) => reorder((all) => setNumber(all, id, n), id)} onRemove={(id) => on.remove([id])} />}
          {panel?.is === 'server' && <TvServerPanel onClose={close} onChanged={reload} />}
          {panel?.is === 'watch' && <WatchPanel key={list.id} list={list} addresses={t.addresses} onClose={close} sent={t.sent} onLogin={(work) => attempt(() => work(list.id), () => loadLists())} />}
          {panel?.is === 'settings' && <SettingsPanel key={list.id} list={list} sources={sources} onClose={close} onUpdate={updateList}
            onCopy={() => setPanel({ is: 'new', copyFrom: list.id })}
            onDelete={() => attempt(() => api.remove(list.id), async () => { close(); await loadLists(); })} />}
          {panel?.is === 'new' && <Panel title="New list" onClose={close}><NewListForm key={panel.copyFrom} lists={t.lists} copyFrom={panel.copyFrom} onCreate={create} />
            <p className="tvl-note">It gets its own login. Changing one list never changes another.</p></Panel>}
        </div>
      )}
    </div>
  );
}

const Problem = ({ text, onRetry }) => (
  <div className="tvl-start" role="alert"><h2>Couldn't load your lists</h2><p>{text}</p><button type="button" className="tvl-b" onClick={onRetry}>Try again</button></div>
);
