import React, { useEffect, useMemo, useState } from 'react';
import api from './api';
import { NewListForm } from './ListPanels';
import { Logo } from './parts';
import './StartScreen.css';

const ROWS = 6;
const COLUMNS = 7;
const PER_COLUMN = 8;
const STEP_MS = 3200;
// Shown on the TV when the Guide has them, so it doesn't open on six local stations.
const KNOWN = ['ESPN', 'CNN', 'History', 'Discovery Channel', 'Comedy Central', 'Bravo', 'FS1', 'AMC', 'TNT', 'Animal Planet', 'NFL Network', 'Food Network'];

/** The user's own Guide: channels with a logo, and what each is showing. Nothing yet, or none: []. */
function useGuideChannels() {
  const [channels, setChannels] = useState([]);
  useEffect(() => {
    let gone = false;
    api.lineup().then(({ channels: all = [], programs = {} }) => {
      if (gone) return;
      const now = Date.now();
      setChannels(all.filter((c) => c.logo).map((c) => {
        const on = programs[c.key]?.find((p) => new Date(p.start) <= now && new Date(p.stop) > now);
        return { key: c.key, name: c.name, logo: c.logo, title: on?.title, done: on ? (now - new Date(on.start)) / (new Date(on.stop) - new Date(on.start)) : 0 };
      }));
    }).catch(() => { /* only decoration: the form works without it */ });
    return () => { gone = true; };
  }, []);
  return channels;
}

const forTv = (channels) => {
  const on = channels.filter((c) => c.title);
  const known = KNOWN.map((n) => on.find((c) => c.name === n)).filter(Boolean);
  return [...known, ...on.filter((c) => !known.includes(c))].slice(0, ROWS);
};

/** Columns of logos sliding past each other. Each holds its logos twice, so the loop has no seam. */
const Wall = React.memo(function Wall({ channels }) {
  const columns = useMemo(() => {
    if (channels.length < 12) return [];
    const every = Math.max(1, Math.floor(channels.length / (COLUMNS * PER_COLUMN))); // from all categories
    const picked = Array.from({ length: COLUMNS * PER_COLUMN }, (_, i) => channels[(i * every) % channels.length]);
    return Array.from({ length: COLUMNS }, (_, c) => picked.filter((_x, i) => i % COLUMNS === c));
  }, [channels]);
  return (
    <div className="tvs-wall" aria-hidden="true">
      {columns.map((column, i) => (
        <div key={i} className="tvs-col">{[...column, ...column].map((c, j) => <Logo key={j} src={c.logo} name={c.name} />)}</div>
      ))}
    </div>
  );
});

function Tv({ name, channels }) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (channels.length < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setInterval(() => setAt((i) => (i + 1) % channels.length), STEP_MS);
    return () => clearInterval(timer);
  }, [channels.length]);
  return (
    <div className="tvs-tv" aria-hidden="true">
      <div className="tvs-light">{channels.map((c, i) => <img key={c.key} src={c.logo} alt="" className={i === at ? 'on' : ''} />)}</div>
      <div className="tvs-screen">
        <div className="tvs-title">{name.trim() || 'Living room'}</div>
        <div className="tvs-rows">
          {channels.length > 0 && <i className="tvs-pick" style={{ transform: `translateY(${at * 100}%)` }} />}
          {channels.map((c, i) => (
            <div key={c.key} className={`tvs-row${i === at ? ' on' : ''}`} style={{ '--i': i }}>
              <span>{i + 1}</span><Logo src={c.logo} name={c.name} />
              <div><b>{c.name}</b><small>{c.title}</small></div>
              <u><i style={{ width: `${Math.round(Math.min(1, Math.max(0.04, c.done)) * 100)}%` }} /></u>
            </div>
          ))}
          {!channels.length && <p>Your channels go here</p>}
        </div>
      </div>
      <div className="tvs-stand" />
    </div>
  );
}

/** The first visit, with no lists yet: make one, and see it on the TV as you name it. */
export default function StartScreen({ onCreate, oldLogin, onBringOver }) {
  const channels = useGuideChannels();
  const onTv = useMemo(() => forTv(channels), [channels]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const bring = async () => { setBusy(true); await onBringOver(); setBusy(false); };
  return (
    <div className="tvs">
      <Wall channels={channels} />
      <div className="tvs-scroll"><div className="tvs-in">
        <div className="tvs-text">
          <h1>Your channels, on any TV</h1>
          <p>Pick them, put them in order and name them your way. Each list gets its own login for the IPTV app on a TV, phone or box.</p>
          <NewListForm lists={[]} onCreate={onCreate} onName={setName} first />
          {oldLogin && (
            <div className="tvs-old">
              <p><b>You already have a TV login.</b> Turn it into a list and it keeps its username and password.</p>
              <button type="button" className="tvl-b" onClick={bring} disabled={busy}>{busy ? 'Bringing it over' : 'Bring it over'}</button>
            </div>
          )}
        </div>
        <Tv name={name} channels={onTv} />
      </div></div>
    </div>
  );
}
