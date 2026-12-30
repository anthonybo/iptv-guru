import React, { Suspense, lazy, useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { showToast } from '../../components/Toast';
import api, { errorText } from './api';
import FeedResults from './FeedResults';
import AddRow from './AddRow';
import AlwaysOn, { titleKey } from './AlwaysOn';
import { Chips, Icon, Loading } from './parts';
import { groups } from './order';
import { RunBar, stateOf } from './Testing';
import useFirstScreen from '../../utils/useFirstScreen';
import { useFeedSearch } from './useFeedSearch';
import { TRIES, useFeedTests } from './useFeedTests';

const PickerPreview = lazy(() => import('../../components/MultiView/PickerPreview'));
const ALL = 'All', ALWAYS_ON = '24/7';
const feedKey = (f) => `${f.sourceId}|${f.id}`;

/** Left: everything that can be added. The Guide's channels first, then any feed that matches the search. */
export default function AddShelf({ listId, available: guide, channels, sourceIds, sessionId, onAdd, onRetry }) {
  const available = guide?.rows;
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim().toLowerCase());
  const [chip, setChip] = useState(ALL);
  const box = useRef(null);
  const pick = (c) => { setChip(c); if (box.current) box.current.scrollTop = 0; };
  const found = useFeedSearch(text, sourceIds);

  // One preview at a time: { key, item, feeds, at }. A Guide channel has several feeds to fall back on.
  const [preview, setPreview] = useState(null);
  const current = preview?.feeds[preview.at];
  const watching = useRef(null);
  watching.current = current;
  const wanted = useRef(null);
  const closePreview = useCallback(() => { wanted.current = null; setPreview(null); }, []);
  const tests = useFeedTests(useCallback((feed) => {
    if (Number(watching.current?.sourceId) !== Number(feed.sourceId)) return false;
    closePreview();
    return true;
  }, [closePreview]));
  const { results, run, last, test, stop, dismiss } = tests;

  const feedsOf = useCallback(async (item) => (await api.guideFeeds(listId, item.key)).feeds, [listId]);
  const testGuide = useCallback((items) => test(items.map((i) => ({ key: i.key, name: i.name, feedsOf: () => feedsOf(i) }))), [test, feedsOf]);

  // A preview and a test on one account would cut each other off: the last one asked for wins.
  const show = useCallback(async (item) => {
    stop();
    if (wanted.current === item.key) { closePreview(); return; }
    wanted.current = item.key;
    const single = item.sourceId !== undefined;
    try {
      const works = results[item.key]?.feed;
      const all = single ? [item] : await feedsOf(item);
      const feeds = works ? [works, ...all.filter((f) => feedKey(f) !== feedKey(works))] : all;
      if (wanted.current !== item.key) return;
      if (!feeds.length) throw new Error('it has no feeds');
      setPreview({ key: item.key, item, feeds: feeds.slice(0, TRIES), at: 0 });
    } catch (e) { if (wanted.current === item.key) { closePreview(); showToast(`Couldn't preview ${item.name}: ${errorText(e)}`, 'error'); } }
  }, [stop, closePreview, feedsOf, results]);
  const next = () => {
    if (preview.at + 1 >= preview.feeds.length) return false;
    setPreview((p) => p && { ...p, at: p.at + 1 });
    return true;
  };
  // A feed seen to play goes first on the TV; the Guide's others stay behind it.
  // A 24/7 channel isn't in the Guide, so it brings all its feeds.
  const addItems = useCallback(async (items, onScreen) => {
    if (items[0].category === ALWAYS_ON) showToast(`Finding the best feeds for ${items[0].name}`); // seconds, the first time
    try {
      await onAdd(await Promise.all(items.map(async (i) => {
        const works = onScreen || results[i.key]?.feed;
        const first = works ? [{ sourceId: Number(works.sourceId), id: works.id }] : [];
        if (i.category !== ALWAYS_ON) return works ? { ...i, feeds: first } : i;
        const rest = (await feedsOf(i)).map((f) => ({ sourceId: Number(f.sourceId), id: f.id })).filter((f) => !first.some((w) => feedKey(w) === feedKey(f)));
        const feeds = [...first, ...rest];
        if (!feeds.length) throw new Error('it has no feeds on this list’s accounts');
        return { ...i, sourceId: feeds[0].sourceId, feeds };
      })));
    } catch (e) { showToast(`Couldn't add ${items[0].name}: ${errorText(e)}`, 'error'); }
  }, [onAdd, results, feedsOf]);
  const addGuide = useCallback((items) => addItems(items), [addItems]);

  const have = useMemo(() => new Set((channels || []).flatMap((c) => [`${c.epg_source_id}|${c.epg_channel_id}`, ...c.feeds.map(feedKey), ...(c.epg_channel_id ? [] : [titleKey(c.name)])])), [channels]);
  const kinds = useMemo(() => groups(available || []).map((g) => g.name), [available]);
  const inChip = chip === ALL || kinds.includes(chip) ? chip : ALL;
  const shown = useMemo(() => groups((available || []).filter((c) => (inChip === ALL || c.category === inChip) && (!query || c.name.toLowerCase().includes(query) || c.now?.toLowerCase().includes(query)))), [available, query, inChip]);
  const limit = useFirstScreen();
  let room = limit;
  const seen = current && (results[feedKey(current)] || (feedKey(results[preview.key]?.feed || {}) === feedKey(current) ? results[preview.key] : current.last));

  return (
    <section className="tvl-col tvl-from" aria-label="Channels to add">
      <div className="tvl-hd">
        <label className="tvl-search">
          <Icon name="search" />
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search channels to add"
            placeholder={available?.length ? `Search ${available.length.toLocaleString()} channels, or any feed` : 'Search channels, or any feed'} />
        </label>
      </div>
      {(kinds.length > 0 || guide) && <Chips label="Category" options={[ALL, ...kinds, ALWAYS_ON]} value={chip === ALWAYS_ON ? ALWAYS_ON : inChip} onPick={pick} />}
      <div className="tvl-sc" ref={box}>
        {chip === ALWAYS_ON && <AlwaysOn listId={listId} query={query} have={have} tests={tests} previewing={preview?.key} onAdd={addGuide} onTest={testGuide} onPreview={show} />}
        {chip !== ALWAYS_ON && !guide && <Loading slim={!!query} label="Loading your Guide’s channels" />}
        {guide?.error && <p className="tvl-note bad" role="alert">Couldn't load your Guide's channels: {guide.error} <button type="button" className="tvl-b s" onClick={onRetry}>Try again</button></p>}
        {chip !== ALWAYS_ON && shown.map((g) => {
          if (room <= 0) return null;
          const rows = g.items.slice(0, room);
          room -= rows.length;
          const left = channels ? g.items.filter((c) => !have.has(c.key)) : [];
          const testable = g.items.filter((c) => c.feed_count > 0);
          return (
            <section key={g.name}>
              <div className="tvl-g"><h3>{g.name}</h3>
                {testable.length > 1 && <button type="button" className="tvl-b s" onClick={() => testGuide(testable)} aria-label={`Test all ${testable.length} in ${g.name}`}>Test all</button>}
                {left.length ? <button type="button" className="tvl-b s" onClick={() => addGuide(left)}>Add all {left.length}</button> : channels && <small>All in the list</small>}
              </div>
              <ul>{rows.map((c) => {
                const state = stateOf(run, c.key);
                return <AddRow key={c.key} item={c} added={have.has(c.key)} late={guide.late} result={results[c.key]} state={state} step={state === 'now' ? run.step : ''}
                  open={preview?.key === c.key} onAdd={addGuide} onTest={testGuide} onPreview={show} />;
              })}</ul>
            </section>
          );
        })}
        {chip !== ALWAYS_ON && available && !guide.error && !shown.length && <p className="tvl-note">{query ? <>No Guide channel by that name{inChip === ALL ? '.' : <> in {inChip}. <button type="button" className="tvl-b s" onClick={() => pick(ALL)}>Search all</button></>}</> : 'Your Guide has no channels yet. Search above for any feed of your accounts.'}</p>}
        {found.state !== 'idle' && <FeedResults found={found} have={have} tests={tests} previewing={preview?.key} onPreview={show} onAdd={onAdd} />}
      </div>
      <RunBar run={run} last={last} onStop={stop} onClose={dismiss} />
      {current && (
        <Suspense fallback={null}>
          <PickerPreview channel={current} sessionId={sessionId} onClose={closePreview} onFailed={next}
            verdict={seen && seen.status !== 'skipped' ? { status: seen.status === 'failed' ? 'failed' : 'passed', resolution: seen.resolution, error: seen.error } : null}
            onAdd={have.has(preview.key) ? undefined : () => addItems([preview.item], current)} />
        </Suspense>
      )}
    </section>
  );
}
