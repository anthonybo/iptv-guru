import React, { useMemo } from 'react';
import { Icon, Loading, Logo } from './parts';
import { TestButtons, Verdict, stateOf } from './Testing';

const host = (f) => f.host || String(f.sourceName || '').replace(/^[a-z]+:\/\//i, '');

const Row = React.memo(function Row({ f, result, state, added, open, onAdd, onTest, onPreview }) {
  return (
    <li className={`tvl-r feed${added ? ' in' : ''}${open ? ' open' : ''}`}>
      <Logo src={f.logo} name={f.name} />
      <div className="tvl-t"><b title={f.name}>{f.name}</b><small><Verdict result={result} state={state} />{host(f)} #{f.sourceId}</small></div>
      <TestButtons what={`${f.name} on account ${f.sourceId}`} state={state} result={result} open={open} onPreview={() => onPreview(f)} onTest={() => onTest([f])} />
      {added
        ? <span className="tvl-added" title="In this list"><Icon name="check" /><span className="tvl-sr">In this list</span></span>
        : <button type="button" className="tvl-add" onClick={() => onAdd([f])} aria-label={`Add ${f.name}`}><Icon name="plus" /></button>}
    </li>
  );
});

/** Any feed of the user's accounts that matches the search: test it, preview it, add it. */
export default function FeedResults({ found, have, tests, previewing, onPreview, onAdd }) {
  const { results, run, test } = tests;
  const feeds = useMemo(() => found.rows.map((r) => ({
    ...r, key: `${r.sourceId}|${r.id}`, category: r.groupTitle, feeds: [{ sourceId: r.sourceId, id: r.id }],
    last: r.feedStatus && { status: r.feedStatus, resolution: r.resolution, error: r.feedError, testedAt: r.testedAt }
  })), [found.rows]);
  return (
    <section>
      <div className="tvl-g"><h3>Feeds on your accounts</h3>
        {feeds.length > 1 && <button type="button" className="tvl-b s" onClick={() => test(feeds)}>Test all {feeds.length}</button>}
      </div>
      {found.state === 'loading' && !feeds.length && <Loading slim label="Searching your accounts" />}
      {found.state === 'failed' && <p className="tvl-note bad" role="alert">Couldn't search your accounts: {found.error}</p>}
      {found.state === 'done' && !feeds.length && <p className="tvl-note">No feed by that name.</p>}
      <ul>{feeds.map((f) => (
        <Row key={f.key} f={f} result={results[f.key] || f.last} state={stateOf(run, f.key)}
          added={have.has(f.key)} open={previewing === f.key} onAdd={onAdd} onTest={test} onPreview={onPreview} />
      ))}</ul>
    </section>
  );
}
