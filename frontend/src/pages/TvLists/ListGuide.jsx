import React, { useEffect, useMemo, useRef, useState } from 'react';
import api, { errorText } from './api';
import { Loading, Logo } from './parts';
import { keep, last } from '../../utils/lastSeen';

const MIN = 60e3;
const PX = 4;               // per minute
const AGAIN_MS = 5 * MIN;
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const short = (t) => clock(t).replace(/\s?[AP]M$/i, '');
const HEAD = 32, ROW = 54, STEP = 540; // px, as in ListGuide.css; the rows drawn change every STEP of scrolling
const x = (t, from) => ((new Date(t) - from) / MIN) * PX;

/** The list's listings from the server, kept while newer ones are on their way. */
function useListings(listId, channels) {
  const [data, setData] = useState(() => { // as it was a moment ago; not from hours back, when other shows were on
    const was = last(`tvGuide:${listId}`);
    return was && Date.now() - was.at < 30 * MIN ? was : null;
  });
  const [error, setError] = useState(null);
  const [turn, setTurn] = useState(0);
  const has = useMemo(() => (channels || []).map((c) => `${c.id}:${c.name}:${c.epg_source_id}|${c.epg_channel_id}`).sort().join(), [channels]);
  useEffect(() => {
    if (!has) return undefined;
    let on = true;
    api.guide(listId).then((r) => { if (on) { setData(keep(`tvGuide:${listId}`, { at: Date.now(), from: +new Date(r.from), to: +new Date(r.to), of: r.programs })); setError(null); } }, (e) => { if (on) setError(errorText(e)); });
    const timer = setTimeout(() => setTurn((n) => n + 1), AGAIN_MS);
    return () => { on = false; clearTimeout(timer); };
  }, [listId, has, turn]);
  return { data, error, retry: () => setTurn((n) => n + 1) };
}

const Row = React.memo(function Row({ c, near, programs, from, to, now, open, onEdit }) {
  const none = programs?.[0]?.placeholder;
  return (
    <li className={`tvg-r${open ? ' open' : ''}`}>
      <button type="button" className="tvg-ch" onClick={() => onEdit(c.id)} aria-label={`Edit ${c.number} ${c.name}`}>
        <span className="tvl-no">{c.number}</span><Logo src={c.logo} name={c.name} /><b title={c.name}>{c.name}</b>
      </button>
      <div className="tvg-line">
        {near && !programs && <span className="tvg-p none" style={{ left: 0, width: x(to, from) }}><span><b>Loading listings</b></span></span>}
        {near && programs?.map((p) => {
          const left = Math.max(0, x(p.start, from));
          const width = Math.min(x(to, from), x(p.stop, from)) - left;
          const live = +new Date(p.start) <= now && +new Date(p.stop) > now;
          const when = `${clock(p.start)} – ${clock(p.stop)}`;
          return width > 0 && (
            <span key={p.start} className={`tvg-p${live ? ' live' : ''}${none ? ' none' : ''}`} style={{ left, width }} title={`${p.title}${p.sub_title ? `: ${p.sub_title}` : ''}, ${when}`}>
              <span><b>{p.title}</b><small>{none ? 'No listings, so the TV shows the channel name' : `${short(p.start)} – ${short(p.stop)}`}</small></span>
            </span>
          );
        })}
      </div>
    </li>
  );
});

/** The open list as a TV app shows it: same channels, numbers, order and listings as the TV is sent. */
export default function ListGuide({ list, channels, shown, editing, onEdit }) {
  const { data, error, retry } = useListings(list.id, channels);
  const [now, setNow] = useState(Date.now);
  const box = useRef(null);
  const [view, setView] = useState({ at: 0, tall: 900 }); // hundreds of channels have thousands of shows: only those near the screen are drawn
  const scrolled = (e) => {
    const at = Math.floor(e.currentTarget.scrollTop / STEP) * STEP;
    const tall = e.currentTarget.clientHeight;
    setView((v) => (v.at === at && v.tall === tall ? v : { at, tall }));
  };
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30e3); return () => clearInterval(t); }, []);

  if (!data) return error ? <p className="tvl-note bad tvg-pad" role="alert">Couldn't load the listings: {error} <button type="button" className="tvl-b s" onClick={retry}>Try again</button></p> : <Loading label="Loading the TV guide" />;
  const { from, to } = data;
  const ticks = Array.from({ length: Math.ceil((to - from) / (30 * MIN)) }, (_, i) => from + i * 30 * MIN);
  let y = 0;
  const near = () => { const mine = y; y += ROW; return mine > view.at - STEP && mine < view.at + Math.max(900, view.tall) + 2 * STEP; };
  return (
    <div className="tvg" ref={box} onScroll={scrolled} tabIndex={0} role="group" aria-label={`TV guide of ${list.name}`}>
      <div className="tvg-in" style={{ '--w': `${x(to, from)}px` }}>
        <div className="tvg-top">
          <button type="button" className="tvg-now" onClick={() => box.current?.scrollTo?.({ left: 0, behavior: 'smooth' })}>Now {clock(now)}</button>
          <div className="tvg-line">{ticks.map((t) => <span key={t} style={{ left: x(t, from) }}>{clock(t)}</span>)}</div>
        </div>
        {shown.map((g) => { y += HEAD; return (
          <section key={g.name}>
            <h3><span>{g.name}</span></h3>
            <ul>{g.items.map((c) => <Row key={c.id} c={c} near={near()} programs={data.of[c.id]} from={from} to={to} now={now} open={c.id === editing} onEdit={onEdit} />)}</ul>
          </section>
        ); })}
        {now >= from && now < to && <i className="tvg-at" style={{ '--x': `${x(now, from)}px` }} aria-hidden="true" />}
      </div>
    </div>
  );
}
