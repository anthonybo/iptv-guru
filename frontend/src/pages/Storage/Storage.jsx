import React, { Suspense } from 'react';
import { showToast } from '../../components/Toast';
import { THEMES, VIEWS, pick } from './looks';
import { count, size } from './measure';
import useStorage, { useChoice } from './useStorage';
import './Storage.css';

const when = (at) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const WHY = {
  empty: (k) => `${count(k.count, 'account')} hold${k.count === 1 ? 's' : ''} ${size(k.bytes)} with no channels in it`,
  removed: (k) => `${count(k.count, 'account')} you removed left ${size(k.bytes)} behind`,
  guide: (k) => `${count(k.count, 'guide')} you don’t use left ${size(k.bytes)} of old listings`
};
const list = (parts) => (parts.length < 2 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

function CleanUp({ clean, job, onClean, onAuto }) {
  const busy = job && !job.ended;
  const why = Object.keys(WHY).filter((k) => clean.kinds[k]).map((k) => WHY[k](clean.kinds[k]));
  const [past] = clean.history;
  return (
    <section className={`sto-clean${clean.bytes ? ' some' : ''}`} aria-label="Cleaning up">
      <div aria-live="polite">
        <h2>{busy ? 'Cleaning up' : clean.bytes ? `${size(clean.bytes)} can be freed` : 'Nothing to clean up'}</h2>
        {busy ? <p>{job.total ? `${job.done} of ${job.total}` : 'Looking for what is left over'}</p> : (
          <>
            {why.length > 0 && <p>{list(why)}. Nothing you use is touched.</p>}
            {job?.error && <p className="bad" role="alert">{job.error}. Try again</p>}
            {job?.busy > 0 && <p>{count(job.busy, 'table')} {job.busy === 1 ? 'was' : 'were'} in use. Try again in a minute.</p>}
            {past && <p>Last cleaned {when(past.at)}: {size(past.freed)} freed{past.byHand ? '' : ' automatically'}.</p>}
          </>
        )}
        {busy && job.total > 0 && <div className="prog"><span style={{ width: `${(job.done / job.total) * 100}%` }} /></div>}
      </div>
      <button type="button" className="sto-auto" role="switch" aria-checked={clean.auto} onClick={() => onAuto(!clean.auto)}><i aria-hidden="true" /><span>Clean up automatically<small>After each guide update</small></span></button>
      {(clean.bytes > 0 || busy) && <button type="button" className="sto-btn" disabled={busy} onClick={onClean}>Free {size(clean.bytes)}</button>}
    </section>
  );
}

/** Storage: what the app keeps, how big it is and where, seen five ways in six colour themes. */
export default function Storage() {
  const { data, error, job, load, clean, setAuto } = useStorage();
  const [viewId, setView] = useChoice('view');
  const [themeId, setTheme] = useChoice('theme');
  const view = pick(VIEWS, viewId);
  const theme = pick(THEMES, themeId);
  const auto = async (on) => { if (!await setAuto(on)) showToast('Not saved. Try again', 'error'); };
  return (
    <div className="sto" data-theme={theme.id}>
      <header>
        <div><h1>Storage</h1><p>{data ? `IPTV Guru uses ${size(data.bytes)}. ${size(data.disk.free)} is free on ${data.computer}.` : 'What IPTV Guru keeps, and where'}</p></div>
        <fieldset className="sto-themes"><legend>Theme: {theme.name}</legend>
          {THEMES.map((t) => (
            <label key={t.id} data-theme={t.id} title={t.name}><input type="radio" name="sto-theme" checked={t.id === theme.id} onChange={() => setTheme(t.id)} aria-label={t.name} /><span aria-hidden="true"><i /><i /><i /><i /></span></label>
          ))}
        </fieldset>
      </header>
      <div className="sto-views" role="group" aria-label="View">{VIEWS.map((v) => <button key={v.id} type="button" aria-pressed={v.id === view.id} onClick={() => setView(v.id)} title={v.about}>{v.name}</button>)}</div>
      {error && <p className="bad" role="alert">{data ? 'Couldn’t update these numbers' : 'Couldn’t measure what is stored'}: {error}. <button type="button" className="sto-link" onClick={load}>Try again</button></p>}
      {!data && !error && <p className="load-late soft" role="status">Measuring…</p>}
      {data && (
        <>
          <Suspense fallback={<div className="sto-wait" />}><view.Component data={data} /></Suspense>
          <CleanUp clean={data.clean} job={job} onClean={clean} onAuto={auto} />
        </>
      )}
    </div>
  );
}
