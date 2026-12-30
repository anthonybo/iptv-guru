import React, { useState } from 'react';
import { funName } from './funNames';
import { Icon, Panel, SaveField, Sure } from './parts';

export function SettingsPanel({ list, sources, onUpdate, onCopy, onDelete, onClose }) {
  const [text, setText] = useState('');
  const chosen = list.source_ids;
  const [picking, setPicking] = useState(Boolean(chosen));
  const shown = sources.filter((s) => (s.name || '').toLowerCase().includes(text.trim().toLowerCase()));
  const toggle = (id) => onUpdate({ sourceIds: (chosen || []).includes(id) ? chosen.filter((x) => x !== id) : [...(chosen || []), id] });
  return (
    <Panel title="List settings" onClose={onClose}>
      <SaveField label="Name" value={list.name} maxLength={80} onSave={(name) => onUpdate({ name })} />
      <h3>Accounts it may play from</h3>
      <label className="tvl-check"><input type="radio" name="tvl-accounts" checked={!picking} onChange={() => { setPicking(false); if (chosen) onUpdate({ sourceIds: null }); }} /> All {sources.length} accounts</label>
      <label className="tvl-check"><input type="radio" name="tvl-accounts" checked={picking} onChange={() => setPicking(true)} /> Only the ones I pick{chosen ? ` (${chosen.length})` : ''}</label>
      {picking && (
        <div className="tvl-pick">
          {sources.length > 8 && <label className="tvl-search slim"><input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Find an account" aria-label="Find an account" /></label>}
          <ul className="tall">{shown.map((s) => (
            <li key={s.id}><label className="tvl-check"><input type="checkbox" checked={(chosen || []).includes(s.id)} onChange={() => toggle(s.id)} /> {s.name}</label></li>
          ))}</ul>
          {!chosen && <p className="tvl-note">Until you pick one, it uses them all.</p>}
        </div>
      )}
      <div className="tvl-foot">
        <button type="button" className="tvl-b" onClick={onCopy}>Copy this list</button>
        <Sure ask={`Delete ${list.name}? TVs using it stop working.`} onYes={onDelete} className="tvl-b">Delete list</Sure>
      </div>
    </Panel>
  );
}

export function NewListForm({ lists, copyFrom, onCreate, onName, first }) {
  const [name, setName] = useState('');
  const [from, setFrom] = useState(copyFrom || '');
  const [busy, setBusy] = useState(false);
  const [rolls, setRolls] = useState(0);
  const rename = (v) => { setName(v); onName?.(v); };
  const roll = () => { rename(funName([name, ...lists.map((l) => l.name)])); setRolls((n) => n + 1); };
  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    await onCreate({ name: name.trim(), ...(from ? { copyFrom: Number(from) } : {}) });
    setBusy(false);
  };
  return (
    <form className="tvl-new" onSubmit={submit}>
      <div className="tvl-named">
        <label className="tvl-field"><span>Name</span><input autoFocus={!first} value={name} maxLength={80} onChange={(e) => rename(e.target.value)} placeholder="Living room" /></label>
        <button type="button" className="tvl-b tvl-roll" onClick={roll}><span key={rolls} className={rolls ? 'roll' : ''}><Icon name="dice" /></span>Surprise me</button>
      </div>
      {lists.length > 0 && (
        <label className="tvl-field"><span>Start with</span>
          <select value={from} onChange={(e) => setFrom(e.target.value)}><option value="">No channels</option>{lists.map((l) => <option key={l.id} value={l.id}>A copy of {l.name} ({l.channel_count})</option>)}</select>
        </label>
      )}
      <button type="submit" className="tvl-b go" disabled={!name.trim() || busy}>{busy ? 'Making the list' : 'Make the list'}</button>
    </form>
  );
}
