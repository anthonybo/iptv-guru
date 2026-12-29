import React, { useState } from 'react';
import { Copy, Panel, SaveField, Sure } from './parts';

const isTailscale = (a) => /\/\/100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a);
export const sortAddresses = (list) => [...list].sort((a, b) => isTailscale(a) - isTailscale(b));

/** What to type into a TV app, once. */
export function WatchPanel({ list, addresses, onNewPassword, onClose }) {
  const all = sortAddresses(addresses);
  const [picked, setPicked] = useState(null);
  const address = picked || all[0] || window.location.origin;
  const login = `username=${encodeURIComponent(list.username)}&password=${encodeURIComponent(list.password)}`;
  const rows = [['Address', address], ['Username', list.username], ['Password', list.password]];
  return (
    <Panel title={`Watch ${list.name} on a TV`} onClose={onClose}>
      <p className="tvl-note">In any IPTV app choose Xtream login and type these once. Changes you make to this list show up the next time the app refreshes its channels.</p>
      <dl className="tvl-login">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd><Copy text={v} label={k.toLowerCase()} /></div>)}</dl>
      {all.length > 1 && (
        <label className="tvl-field"><span>This computer has more than one address</span>
          <select value={address} onChange={(e) => setPicked(e.target.value)}>{all.map((a) => <option key={a} value={a}>{a.replace('http://', '')}{isTailscale(a) ? ' (Tailscale, away from home)' : ''}</option>)}</select>
        </label>
      )}
      <p className="tvl-note">The TV must reach this computer, so it has to be on and on the same network.</p>
      <h3>For apps that want links</h3>
      <dl className="tvl-login">
        <div><dt>Playlist</dt><dd className="note">Includes the login</dd><Copy text={`${address}/get.php?${login}&type=m3u_plus&output=ts`} label="playlist link" /></div>
        <div><dt>Guide</dt><dd className="note">Includes the login</dd><Copy text={`${address}/xmltv.php?${login}`} label="guide link" /></div>
      </dl>
      <p className="tvl-note">{list.last_used ? `Last used by a TV ${new Date(list.last_used).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : 'No TV has signed in to this list yet.'}</p>
      <div className="tvl-foot"><Sure ask="TVs signed in now stop working until you type the new one." onYes={onNewPassword}>New password</Sure></div>
    </Panel>
  );
}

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

export function NewListForm({ lists, copyFrom, onCreate, first }) {
  const [name, setName] = useState('');
  const [from, setFrom] = useState(copyFrom || '');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    await onCreate({ name: name.trim(), ...(from ? { copyFrom: Number(from) } : {}) });
    setBusy(false);
  };
  return (
    <form className="tvl-new" onSubmit={submit}>
      <label className="tvl-field"><span>Name</span><input autoFocus={!first} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Living room" /></label>
      {lists.length > 0 && (
        <label className="tvl-field"><span>Start with</span>
          <select value={from} onChange={(e) => setFrom(e.target.value)}><option value="">No channels</option>{lists.map((l) => <option key={l.id} value={l.id}>A copy of {l.name} ({l.channel_count})</option>)}</select>
        </label>
      )}
      <button type="submit" className="tvl-b go" disabled={!name.trim() || busy}>{busy ? 'Making the list' : 'Make the list'}</button>
    </form>
  );
}
