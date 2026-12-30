import React, { useEffect, useState } from 'react';
import api from './api';
import { funUsername, randomPassword } from './funNames';
import { Copy, Icon, Panel, Sure } from './parts';

const isTailscale = (a) => /\/\/100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a);
export const sortAddresses = (list) => [...list].sort((a, b) => isTailscale(a) - isTailscale(b));

const SENT = {
  sent: 'Your TV server is up to date.',
  waiting: 'Saved. Getting it ready to send…',
  sending: 'Sending it to your TV server…',
  starting: 'Your TV server is switching to it…',
  failed: "Your TV server isn't answering, so TVs still get the last version. Trying again every minute.",
};
const DONE = { waiting: 1, sending: 2, starting: 3, sent: 4 };

/** How far the latest change is on its way to the small computer the TVs use. */
function Progress({ sent, ready, waits }) {
  const step = DONE[sent.state];
  return (
    <div className={`tvl-sent ${sent.state}`} role="status">
      <p><i aria-hidden="true" />{sent.state === 'sent' && ready ? ready : SENT[sent.state]}</p>
      {step < 4 && <div className="tvl-bar" aria-hidden="true"><b style={{ transform: `scaleX(${step / 4})` }} /></div>}
      {step !== 4 && waits && <p className="tvl-note">{waits}</p>}
    </div>
  );
}

/** Asked again while the panel is open: often while something is on its way, now and then when not. */
function useSent(first) {
  const [sent, setSent] = useState(first);
  const on = Boolean(first);
  const moving = Boolean(sent) && sent.state in DONE && sent.state !== 'sent';
  useEffect(() => {
    if (!on) return undefined;
    const ask = () => api.sent().then((r) => setSent(r.sent)).catch(() => {});
    if (!moving) ask();
    const t = setInterval(ask, moving ? 500 : 4000);
    return () => clearInterval(t);
  }, [on, moving]);
  return [sent, () => setSent((s) => (s && s.state !== 'failed' ? { state: 'waiting' } : s))];
}

function Random({ what, onClick }) {
  const [rolls, setRolls] = useState(0);
  return <button type="button" className="tvl-b s tvl-roll" aria-label={`Random ${what}`} onClick={() => { setRolls((n) => n + 1); onClick(); }}><span key={rolls} className={rolls ? 'roll' : ''}><Icon name="dice" /></span>Random</button>;
}

/** A new login, or changes to one. */
function LoginForm({ login, onSave, onCancel }) {
  const [draft, setDraft] = useState(() => (login ? { name: login.name, username: login.username, password: login.password } : { name: '', username: funUsername(), password: randomPassword() }));
  const [busy, setBusy] = useState(false);
  const set = (more) => setDraft((d) => ({ ...d, ...more }));
  const breaks = login && (draft.username !== login.username || draft.password !== login.password);
  const typed = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, autoComplete: 'off', maxLength: 40, required: true };
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    if (await onSave(draft)) onCancel(); else setBusy(false); // refused: what was typed stays
  };
  return (
    <form className="tvl-card" onSubmit={submit} aria-label={login ? 'Change login' : 'New login'}>
      <label className="tvl-field"><span>Who or what it's for (optional)</span><input autoFocus value={draft.name} maxLength={60} placeholder="Living room TV" onChange={(e) => set({ name: e.target.value })} /></label>
      <div className="tvl-named"><label className="tvl-field"><span>Username</span><input {...typed} minLength={3} value={draft.username} onChange={(e) => set({ username: e.target.value })} /></label>
        <Random what="username" onClick={() => set({ username: funUsername() })} /></div>
      <div className="tvl-named"><label className="tvl-field"><span>Password</span><input {...typed} minLength={4} value={draft.password} onChange={(e) => set({ password: e.target.value })} /></label>
        <Random what="password" onClick={() => set({ password: randomPassword() })} /></div>
      {breaks && <p className="tvl-note">TVs using this login stop working until you type the new one there.</p>}
      <div className="tvl-row"><button type="submit" className="tvl-b go" disabled={busy}>{busy ? 'Saving' : login ? 'Save' : 'Add login'}</button><button type="button" className="tvl-b" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

function Login({ login, title, address, only, ownServer, progress, onChange, onRemove }) {
  const query = `username=${encodeURIComponent(login.username)}&password=${encodeURIComponent(login.password)}`;
  return (
    <section className="tvl-card" aria-label={title}>
      <h3>{title}</h3>
      <dl className="tvl-login">{[['Username', login.username], ['Password', login.password]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd><Copy text={v} label={`${k.toLowerCase()} for ${title}`} /></div>)}</dl>
      {progress}
      <details><summary>Links, for apps that ask for them</summary>
        <dl className="tvl-login">
          <div><dt>Playlist</dt><dd className="note">Includes the login</dd><Copy text={`${address}/get.php?${query}&type=m3u_plus&output=ts`} label={`playlist link for ${title}`} /></div>
          <div><dt>Guide</dt><dd className="note">Includes the login</dd><Copy text={`${address}/xmltv.php?${query}`} label={`guide link for ${title}`} /></div>
        </dl>
      </details>
      {!ownServer && <p className="tvl-note">{login.last_used ? `Last used ${new Date(login.last_used).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Not used yet.'}</p>}
      <div className="tvl-row">
        <button type="button" className="tvl-b s" aria-label={`Change ${title}`} onClick={onChange}>Change</button>
        {!only && <Sure ask="TVs using it stop working." onYes={onRemove}>Delete</Sure>}
      </div>
    </section>
  );
}

/** What to type into a TV app, once. Each TV or person can have a login of its own. */
export function WatchPanel({ list, addresses, sent: first, onLogin, onClose }) {
  const [sent, moving] = useSent(first);
  const [changed, setChanged] = useState(null); // the login whose progress is shown on it
  const all = sortAddresses(addresses);
  const [picked, setPicked] = useState(null);
  const [editing, setEditing] = useState(null); // a login's id, or 'new'
  const address = picked || all[0] || window.location.origin;
  const done = () => setEditing(null);
  const save = async (draft, work) => {
    const ok = await onLogin(work);
    if (ok) { moving(); setChanged({ username: draft.username, password: draft.password }); }
    return ok;
  };
  const progressOf = (l) => sent && changed?.username === l.username && changed.password === l.password && (
    <Progress sent={sent} ready="Ready. You can sign in with this on your TV now." waits="Until then, this login won't work on a TV." />
  );
  return (
    <Panel title={`Watch ${list.name} on a TV`} onClose={onClose}>
      <p className="tvl-note">In any IPTV app choose Xtream login, then type the address and one of the logins below. After you change this list, refresh the channels in the app to see it.</p>
      <dl className="tvl-login"><div><dt>Address</dt><dd>{address}</dd><Copy text={address} label="address" /></div></dl>
      {all.length > 1 && (
        <label className="tvl-field"><span>Where the TV is</span>
          <select value={address} onChange={(e) => setPicked(e.target.value)}>{all.map((a) => <option key={a} value={a}>{isTailscale(a) ? 'Anywhere, with Tailscale on' : 'At home'} ({a.replace('http://', '')})</option>)}</select>
        </label>
      )}
      {sent ? <Progress sent={sent} /> : <p className="tvl-note">The TV must reach this computer, so it has to be on and on the same network.</p>}
      {list.logins.map((l, i) => {
        const title = l.name || `Login ${i + 1}`;
        return editing === l.id
          ? <LoginForm key={l.id} login={l} onCancel={done} onSave={(draft) => save(draft, (id) => api.changeLogin(id, l.id, draft))} />
          : <Login key={l.id} login={l} title={title} address={address} only={list.logins.length === 1} ownServer={Boolean(sent)} progress={progressOf(l)} onChange={() => setEditing(l.id)} onRemove={async () => { if (await onLogin((id) => api.removeLogin(id, l.id))) moving(); }} />;
      })}
      {editing === 'new'
        ? <LoginForm onCancel={done} onSave={(draft) => save(draft, (id) => api.addLogin(id, draft))} />
        : <button type="button" className="tvl-b" onClick={() => setEditing('new')}><Icon name="plus" /> Add a login</button>}
    </Panel>
  );
}
