import React, { useCallback, useEffect, useState } from 'react';
import { showToast } from '../../components/Toast';
import api, { errorText } from './api';
import { Loading, Panel, Sure } from './parts';

const ago = (ms) => {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 2880 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
};
const whereIs = (host) => host || 'This computer';

function Job({ job }) {
  if (job.error) return <p className="tvl-alert" role="alert">{job.error}</p>;
  return (
    <div className="tvl-sent" role="status">
      <p><i aria-hidden="true" />{job.step}…</p>
      <div className="tvl-bar" aria-hidden="true"><b style={{ transform: `scaleX(${Math.max(job.done, 0.4) / (job.steps + 0.2)})` }} /></div>
    </div>
  );
}

/** Choosing the computer, for the first time or to move it. */
function Where({ now, busy, onInstall, onCancel }) {
  const [here, setHere] = useState(Boolean(now?.setUp && !now.host));
  const [host, setHost] = useState(now?.host || '');
  const [port, setPort] = useState(now?.port || 8090);
  const moves = now?.setUp && (here ? null : host.trim()) !== now.host;
  return (
    <form className="tvl-card" onSubmit={(e) => { e.preventDefault(); onInstall({ host: here ? null : host.trim(), port: Number(port) }); }}>
      <label className="tvl-check"><input type="radio" name="tvl-where" checked={!here} onChange={() => setHere(false)} /> Another computer, such as a Raspberry Pi</label>
      {!here && (
        <label className="tvl-field"><span>How to reach it</span>
          <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="pi@raspberrypi" required autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          <small>It needs Node.js 20 or newer. This computer must be able to sign in without a password: run <code>ssh-copy-id {host.trim() || 'pi@raspberrypi'}</code> in a terminal once.</small></label>
      )}
      <label className="tvl-check"><input type="radio" name="tvl-where" checked={here} onChange={() => setHere(true)} /> This computer</label>
      {here && <p className="tvl-note">TVs only work while this computer is on and awake.</p>}
      <label className="tvl-field"><span>Port</span><input type="number" min="1024" max="65535" required value={port} onChange={(e) => setPort(e.target.value)} /></label>
      {moves && <p className="tvl-note">It is removed from {whereIs(now.host).replace('This', 'this')} once it works in the new place. TVs then need the new address.</p>}
      <div className="tvl-row"><button type="submit" className="tvl-b go" disabled={busy}>{moves ? 'Move it there' : now?.setUp ? 'Install it again' : 'Install'}</button>
        {onCancel && <button type="button" className="tvl-b" onClick={onCancel}>Cancel</button>}</div>
    </form>
  );
}

function Facts({ it }) {
  const { computer: c, enabled } = it;
  const s = c?.server;
  const rows = [
    ['Runs on', whereIs(it.host)],
    s && ['Channels ready', `${s.ready} of ${s.channels}`, s.ready < s.channels],
    s && ['TV guide', s.guideAt ? `Updated ${ago(s.guideAt)}` : 'Not downloaded yet'],
    s && ['Started', ago(s.since)],
    s && ['Memory', `${Math.round(s.memory / 1048576)} MB`],
    enabled && c?.temperature && ['Temperature', `${c.temperature} °C`, c.temperature > 75],
  ].filter(Boolean);
  return <dl className="tvl-facts">{rows.map(([k, v, warn]) => <div key={k}><dt>{k}</dt><dd className={warn ? 'warn' : ''}>{v}</dd></div>)}</dl>;
}

/** The computer that serves the lists to TVs: how it is, on and off, moving and removing it. */
export function TvServerPanel({ onClose, onChanged }) {
  const [it, setIt] = useState(null);
  const [problem, setProblem] = useState(null);
  const [moving, setMoving] = useState(false);
  const [log, setLog] = useState(null);
  const busy = Boolean(it?.job && !it.job.error);
  const load = useCallback(() => api.tvServer().then((r) => { setIt(r); setProblem(null); }).catch((e) => setProblem(errorText(e))), []);
  useEffect(() => { load(); const t = setInterval(load, busy ? 1000 : 10000); return () => clearInterval(t); }, [load, busy]);
  useEffect(() => { if (!busy) onChanged(); }, [busy, onChanged]);

  const act = async (what, options) => {
    try { const { job } = await api.tvServerDo(what, options); setIt((s) => ({ ...s, job })); setMoving(false); setLog(null); } catch (e) { showToast(errorText(e), 'error'); }
  };
  const showLog = async () => { try { setLog((await api.tvServerLog()).log.trim() || 'Nothing yet'); } catch (e) { showToast(errorText(e), 'error'); } };

  const body = () => {
    if (!it) return problem ? <p className="tvl-alert" role="alert">{problem}</p> : <Loading slim label="Asking your TV server" />;
    if (!it.own) return <p className="tvl-note">Another user of this app set up the TV server, so only they can change it.</p>;
    if (!it.setUp) {
      return (<>
        <p className="tvl-note">A TV server lets your TVs work while this computer is off. It needs very little: a Raspberry Pi is enough. It gets a copy of your lists and the logins of the accounts they use.</p>
        {it.job && <Job job={it.job} />}
        {!busy && <Where onInstall={(o) => act('install', o)} />}
      </>);
    }
    const ok = it.enabled && it.computer?.running;
    const state = !it.enabled ? 'Off' : it.unreachable ? "Can't be reached" : ok ? 'On and working' : it.computer ? 'Not running' : 'Checking';
    return (<>
      <p className={`tvl-state ${ok ? 'ok' : it.enabled && it.computer !== undefined ? 'bad' : ''}`} role="status"><i aria-hidden="true" />{state}</p>
      {it.job && <Job job={it.job} />}
      {it.unreachable && !busy && <p className="tvl-alert" role="alert">{it.unreachable}</p>}
      <Facts it={it} />
      {!it.enabled && <p className="tvl-note">TVs set to its address get nothing while it's off. They can use this computer instead: see Watch on a TV.</p>}
      <div className="tvl-row">
        {it.enabled ? <Sure ask="TVs using it stop working until you turn it on again." onYes={() => act('off')} className="tvl-b">Turn off</Sure>
          : <button type="button" className="tvl-b go" disabled={busy} onClick={() => act('on')}>Turn on</button>}
        {it.enabled && <button type="button" className="tvl-b" disabled={busy} onClick={() => act('restart')}>Restart</button>}
        <button type="button" className="tvl-b" onClick={log === null ? showLog : () => setLog(null)}>{log === null ? 'Show log' : 'Hide log'}</button>
      </div>
      {log !== null && <pre className="tvl-log" tabIndex={0}>{log}</pre>}
      <h3>Where it runs</h3>
      {moving ? <Where now={it} busy={busy} onInstall={(o) => act('install', o)} onCancel={() => setMoving(false)} />
        : <button type="button" className="tvl-b" disabled={busy} onClick={() => setMoving(true)}>Move it or change its port</button>}
      <div className="tvl-foot">
        <Sure ask="This removes the program, your lists and the logins from that computer. Your lists here stay." onYes={() => act('uninstall')} className="tvl-b">Uninstall</Sure>
        {it.unreachable && <Sure ask="Use this if that computer is gone for good. Nothing on it is removed." onYes={() => act('forget')} className="tvl-b">Forget it</Sure>}
      </div>
      <p className="tvl-note">Without this app, uninstall it on that computer with <code>sh ~/list-server/list-server.sh uninstall</code></p>
    </>);
  };
  return <Panel title="TV server" onClose={onClose}>{body()}</Panel>;
}
