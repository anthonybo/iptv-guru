import React, { useState } from 'react';
import { fold, holds, size } from '../measure';
import { DiskBar, DiskLine, Dot, hue, mostlyFree, useTip } from '../parts';

const TURN = Math.PI * 2 * 0.99999; // a full circle has no start and end to draw between
const point = (a, r) => `${(300 + r * Math.sin(a)).toFixed(1)} ${(300 - r * Math.cos(a)).toFixed(1)}`;
const slice = (from, to, inner, outer) => { const far = to - from > Math.PI ? 1 : 0; return `M${point(from, outer)}A${outer} ${outer} 0 ${far} 1 ${point(to, outer)}L${point(to, inner)}A${inner} ${inner} 0 ${far} 0 ${point(from, inner)}Z`; };

/** Inside: what it is. Outside: what is in it. */
export default function Rings({ data }) {
  const [open, setOpen] = useState(null);
  const [tip, over, hide] = useTip();
  const kind = data.kinds.find((k) => k.id === open);
  const total = kind ? kind.bytes : data.bytes;
  const go = (id) => { hide(); setOpen(id); };
  const drawn = [];
  let a = 0;
  for (const k of kind ? [kind] : data.kinds) {
    const wide = (k.bytes / total) * TURN;
    drawn.push({ key: k.id, item: k, kind: k, d: slice(a, a + wide, 140, 205), fill: hue(k.id) });
    let b = a;
    fold(k.kids, kind ? 26 : 12).forEach((c, i) => {
      const w = (c.bytes / total) * TURN;
      const free = mostlyFree(c);
      drawn.push({ key: k.id + c.name + i, item: c, kind: k, d: slice(b, b + w, 209, free ? 262 : 285), fill: `color-mix(in oklab, ${free ? 'var(--warn)' : hue(k.id)} ${i % 2 ? 55 : 70}%, var(--ground))` });
      b += w;
    });
    a += wide;
  }
  return (
    <>
      <div className="sto-rings">
        <svg viewBox="0 0 600 600" role="img" aria-label={`${kind ? kind.name : 'IPTV Guru'}, ${size(total)}. The same numbers are listed beside it.`}>
          {drawn.map((p) => <path key={p.key} d={p.d} style={{ fill: p.fill }} {...over(p.item, total)} onClick={() => go(kind ? null : p.kind.id)} />)}
          <text x="300" y="302" className="much">{size(total)}</text><text x="300" y="334" className="what">{kind ? kind.name : 'IPTV Guru'}</text>
        </svg>
        <div>
          <p className="sto-crumb">{kind ? <><button type="button" onClick={() => go(null)}>Everything</button><span aria-hidden="true">/</span><span>{kind.name}</span></> : <span>The short yellow slices can be freed.</span>}</p>
          <ul className="sto-names">
            {(kind ? fold(kind.kids, 12) : data.kinds).map((k) => {
              const said = <><Dot kind={kind ? kind.id : k.id} /><span>{k.name}{holds(k) && <small>{holds(k)}</small>}</span><b>{size(k.bytes)}</b></>;
              return <li key={k.name}>{kind ? <div>{said}</div> : <button type="button" onClick={() => go(k.id)}>{said}</button>}</li>;
            })}
          </ul>
        </div>
      </div>
      <div className="sto-whole"><DiskBar data={data} /><DiskLine data={data} /></div>
      {tip}
    </>
  );
}
