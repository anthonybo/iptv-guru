import React, { useState } from 'react';
import { Icon } from '../TvLists/parts';
import { week, until } from './say';

export function Flag({ country, icon = 'tv' }) {
  return <span className={`gd-flag${country ? '' : ' plain'}`} aria-hidden="true">{country ? <img src={`/flags/${country}.svg`} alt="" loading="lazy" /> : <Icon name={icon} />}</span>;
}

/** Channel logos; light artwork gets a dark plate. One that doesn't load is left out. */
export function Logos({ logos }) {
  const [gone, setGone] = useState([]);
  const shown = logos.filter((l) => !gone.includes(l.src));
  if (!shown.length) return <span className="gd-logos" />;
  return (
    <span className="gd-logos" role="img" aria-label={`Channels such as ${shown.slice(0, 5).map((l) => l.name).join(', ')}`}>
      {shown.map((l) => <span key={l.src} className={l.light ? 'dark' : ''} title={l.name}><img src={l.src} alt="" loading="lazy" decoding="async" onError={() => setGone((g) => [...g, l.src])} /></span>)}
    </span>
  );
}

export function Week({ end }) {
  const days = week(end);
  const covered = days.filter((d) => d.covered).length;
  return <span className={`gd-week${covered < 2 ? ' low' : ''}`} role="img" aria-label={until(end)} title={until(end)}>{days.map((d, i) => <i key={i} className={d.covered ? 'on' : ''}>{d.day}</i>)}</span>;
}

export const Switch = ({ on, label, onTurn }) => <button type="button" role="switch" aria-checked={on} aria-label={label} className="gd-switch" onClick={() => onTurn(!on)} />;

export const Bar = ({ done }) => <span className={`tvl-bar${done == null ? ' gd-going' : ''}`}><b style={done == null ? undefined : { transform: `scaleX(${done})` }} /></span>;
