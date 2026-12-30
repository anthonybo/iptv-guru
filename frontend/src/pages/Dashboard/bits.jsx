import React, { useEffect, useRef, useState } from 'react';
import { useAppContext } from '../../contexts/AppContext';
import { DAY, HOUR, JOBS, KINDS, STATES, ago, clock, day, lasted, needs, num, some, split } from './say';

export const Dot = ({ state }) => <span className={`dash-dot s-${state}`} aria-hidden="true" />;

/** One tooltip for every mark with data-tip: 489 squares cost one listener, not 489. */
export function Tips({ within }) {
  const box = useRef(null);
  useEffect(() => {
    const root = within.current;
    const show = (e, x, y) => {
      const mark = e.target.closest?.('[data-tip]');
      box.current.hidden = !mark;
      if (!mark) return;
      box.current.textContent = mark.dataset.tip;
      const at = x ? { x, y } : { x: mark.getBoundingClientRect().left, y: mark.getBoundingClientRect().bottom };
      box.current.style.left = `${Math.max(8, Math.min(at.x + 14, window.innerWidth - box.current.offsetWidth - 10))}px`;
      box.current.style.top = `${at.y + 16 + box.current.offsetHeight > window.innerHeight ? at.y - box.current.offsetHeight - 10 : at.y + 16}px`;
    };
    const move = (e) => { if (e.pointerType !== 'touch') show(e, e.clientX, e.clientY); };
    const focus = (e) => { if (e.target.matches(':focus-visible')) show(e); };
    const hide = () => { if (box.current) box.current.hidden = true; };
    const on = { pointermove: move, pointerleave: hide, focusin: focus, focusout: hide };
    Object.entries(on).forEach(([k, f]) => root.addEventListener(k, f));
    return () => Object.entries(on).forEach(([k, f]) => root.removeEventListener(k, f));
  }, [within]);
  return <div className="dash-tip" ref={box} hidden role="presentation" />;
}

export function States({ accounts, onList, tall }) {
  return (
    <>
      <div className={`dash-stack${tall ? ' tall' : ''}`} aria-hidden="true">
        {STATES.filter(([s]) => accounts.states[s]).map(([s, name]) => <span key={s} className={`s-${s}`} style={{ flexGrow: accounts.states[s] }} data-tip={`${name}: ${num(accounts.states[s])} of ${num(accounts.total)}`} />)}
      </div>
      {onList && <ul className="dash-key">{STATES.map(([s, name]) => <li key={s}><button type="button" disabled={!accounts.states[s]} onClick={() => onList({ list: s })}><Dot state={s} />{name} <b>{num(accounts.states[s])}</b></button></li>)}</ul>}
    </>
  );
}

/** Accounts that end, week by week, for a quarter. */
export function Weeks({ accounts: { weeks }, now, height = 74 }) {
  const most = Math.max(1, ...weeks);
  if (!weeks.some(Boolean)) return <p className="soft">None in the next three months</p>;
  return (
    <div className="dash-weeks" role="img" aria-label={`Accounts that expire in each of the next 13 weeks: ${weeks.join(', ')}`}>
      {weeks.map((n, i) => (
        <span key={i} data-tip={`${day(now + i * 7 * DAY)} to ${day(now + (i + 1) * 7 * DAY)}\n${some(n, 'account')}`}>
          <b>{n || ''}</b><i className={i ? 's-over' : 's-part'} style={{ height: n ? Math.max(3, (n / most) * height) : 0 }} /><em>{i % 4 === 0 ? (i ? day(now + i * 7 * DAY) : 'This week') : ''}</em>
        </span>
      ))}
    </div>
  );
}

/** How busy the app was, hour by hour, for a week. */
export function Busy({ busy, now, height = 84 }) {
  const from = now - 7 * DAY;
  const most = Math.max(1, ...busy.map((b) => b.n));
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 6 + i); return +d; });
  const x = (t) => ((t - from) / (7 * DAY)) * 100;
  return (
    <div className="dash-busy">
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" height={height} role="img" aria-label={`How busy the app was in the last week. Most: ${num(most)} requests a minute`}>
        {days.map((d) => <path key={d} d={`M${x(d)} 0V${height}`} />)}
        {busy.filter((b) => b.at >= from).map((b) => { const h = Math.max(1, (b.n / most) * height); return <rect key={b.at} x={x(b.at)} y={height - h} width={0.5} height={h} data-tip={`${new Date(b.at).toLocaleString([], { weekday: 'long', hour: 'numeric' })}\n${some(b.n, 'request')} a minute`} />; })}
      </svg>
      <div aria-hidden="true">{days.map((d) => <span key={d} style={{ left: `${x(d)}%` }}>{new Date(d).toLocaleDateString([], { weekday: 'short' })}</span>)}</div>
    </div>
  );
}

export function Needs({ data, onList }) {
  const { setActiveTab } = useAppContext();
  const all = needs(data);
  return (
    <section className="dash-box dash-needs"><h2>Needs you</h2>
      {!all.length && <p className="soft">Nothing right now</p>}
      <ul>{all.map((n) => <li key={n.id}><button type="button" onClick={() => (n.go.page ? setActiveTab(n.go.page) : onList(n.go))}><Dot state={n.state} /><span>{n.title}<small>{n.more}</small></span><em>{n.go.page ? 'Open' : 'See them'}</em></button></li>)}</ul>
    </section>
  );
}

export const Crest = ({ side }) => (side.logo ? <img src={side.logo} alt="" loading="lazy" width="22" height="22" /> : <span />);
export const When = ({ game }) => <span className={game.live ? 'live' : 'soft'}>{game.live ? game.clock || 'On now' : game.over ? 'Ended' : clock(game.at)}</span>;
export const scored = (g) => (g.live || g.over) && g.away.score !== null && g.home.score !== null;

export function Games({ games, max = 6, title = 'On now and next' }) {
  const { setActiveTab } = useAppContext();
  const { live, next } = split(games);
  const shown = [...live, ...next].slice(0, max);
  return (
    <section className="dash-box"><div className="dash-row"><h2>{title}</h2><button type="button" className="dash-link" onClick={() => setActiveTab('liveevents')}>All games</button></div>
      {!shown.length && <p className="soft">{games ? 'No more games today' : 'The games couldn’t be read'}</p>}
      <ul className="dash-games">{shown.map((g) => (
        <li key={g.id}><Crest side={g.away} /><span>{g.away.name || g.name}</span><b>{scored(g) ? g.away.score : ''}</b><Crest side={g.home} /><span>{g.home.name}</span><b>{scored(g) ? g.home.score : ''}</b><span /><When game={g} /><span className="soft">{g.on || g.league}</span></li>
      ))}</ul>
    </section>
  );
}

/** What plays, and what works in the background. */
export function Playing({ now }) {
  return (
    <section className="dash-box" aria-live="off"><div className="dash-row"><h2>Playing</h2>{now?.playing.length > 0 && <span className="soft">{now.mbps.toFixed(1)} Mbps in all</span>}</div>
      {now && !now.playing.length && <p className="soft">Nothing is playing</p>}
      <ul className="dash-playing">{now?.playing.map((p) => (
        <li key={p.id}><span>{p.name}<small>{[KINDS[p.kind], p.from, lasted(p.seconds)].filter(Boolean).join(', ')}</small></span><b>{p.mbps ? `${p.mbps.toFixed(1)} Mbps` : 'Buffered'}</b></li>
      ))}</ul>
      {now?.jobs.map((j) => <div className="dash-job" key={j.id}><span>{JOBS[j.id]}<small>{j.step}</small></span><b>{Math.round(j.done * 100)}%</b><i><i style={{ width: `${j.done * 100}%` }} /></i></div>)}
      {now && <p className="soft dash-up">Server up for {lasted(now.server.up)}</p>}
    </section>
  );
}

export function GuideBox({ guide, now }) {
  const { setActiveTab } = useAppContext();
  if (!guide) return null;
  const used = guide.guides.filter((g) => g.channels);
  return (
    <section className="dash-box"><div className="dash-row"><h2>TV guide</h2><button type="button" className="dash-link" onClick={() => setActiveTab('epg')}>EPG sources</button></div>
      <p><span className="dash-big">{num(guide.channels)}</span> <span className="soft">{guide.channels === 1 ? 'channel' : 'channels'}</span></p>
      <div className="dash-stack" aria-hidden="true">{used.map((g, i) => <span key={g.id} style={{ flexGrow: g.channels, background: 'var(--accent)', opacity: Math.max(0.25, 1 - i * 0.1) }} data-tip={`${g.name}\n${some(g.channels, 'channel')}${g.loadedAt ? `\nUpdated ${ago(g.loadedAt, now)}` : ''}`} />)}</div>
      <p className="soft">{some(guide.guides.length, 'guide')}, {some(guide.programs, 'program')}</p>
    </section>
  );
}

export function StorageBox({ storage: s }) {
  const { setActiveTab } = useAppContext();
  if (!s) return null;
  return (
    <section className="dash-box"><div className="dash-row"><h2>Storage</h2><button type="button" className="dash-link" onClick={() => setActiveTab('storage')}>Storage</button></div>
      <p><Bytes of={s.free} /> <span className="soft">free</span></p>
      <div className="dash-stack" aria-hidden="true"><span style={{ flexGrow: s.bytes, background: 'var(--accent)' }} data-tip={`IPTV Guru\n${amount(s.bytes)}`} /><span style={{ flexGrow: s.disk.bytes - s.free - s.bytes, background: 'var(--rest)' }} data-tip={`Everything else\n${amount(s.disk.bytes - s.free - s.bytes)}`} /><span style={{ flexGrow: s.free, background: 'var(--track)' }} data-tip={`Free\n${amount(s.free)}`} /></div>
      <p className="soft">IPTV Guru uses {amount(s.bytes)} of {amount(s.disk.bytes)}</p>
    </section>
  );
}
const amount = (b) => (b >= 1e11 ? `${Math.round(b / 1e9)} GB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const Bytes = ({ of }) => <span className="dash-big">{amount(of)}</span>;

/** The time, moving on once a minute. */
export function useClock() {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setT(Date.now()), 60e3); return () => clearInterval(i); }, []);
  return t;
}
export { HOUR };
