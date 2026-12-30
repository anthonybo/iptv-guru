import React from 'react';
import { Feeds, Icon, Logo } from './parts';
import { TestButtons, Verdict } from './Testing';

/** A channel that can be added: a Guide one, or a 24/7 one. */
const AddRow = React.memo(function AddRow({ item, added, late, result, state, step, open, onAdd, onTest, onPreview }) {
  return (
    <li className={`tvl-r${added ? ' in' : ''}${open ? ' open' : ''}`}>
      <Logo src={item.logo} name={item.name} />
      <div className="tvl-t"><b>{item.name}</b><small><Verdict result={result} state={state} step={step} />{item.now ?? (item.category === '24/7' ? 'On around the clock' : late ? 'Loading what’s on' : 'No listings')}</small></div>
      {item.feed_count !== null && <Feeds n={item.feed_count} />}
      {item.feed_count !== 0 && <TestButtons what={item.name} state={state} result={result} open={open} onPreview={() => onPreview(item)} onTest={() => onTest([item])} />}
      {added
        ? <span className="tvl-added" title="In this list"><Icon name="check" /><span className="tvl-sr">In this list</span></span>
        : <button type="button" className="tvl-add" onClick={() => onAdd([item])} aria-label={`Add ${item.name}`}><Icon name="plus" /></button>}
    </li>
  );
});

export default AddRow;
