import React, { useState } from 'react';
import { diskParts, fold, heights, holds, size } from '../measure';
import { hue, mostlyFree, useTip } from '../parts';

const TALL = 570;

function Lane({ title, items, of, open, onOpen, over }) {
  const hs = heights(items, TALL - (items.length - 1) * 2);
  const top = hs.slice(0, open).reduce((n, h) => n + h + 2, 0);
  const end = top + hs[open];
  return (
    <div className="sto-lane">
      <h2>{title}</h2>
      <div className="in">
        <div className="stack">
          {items.map((i, n) => {
            const Tag = onOpen ? 'button' : 'div';
            return (
              <Tag key={i.name} {...(onOpen ? { type: 'button', 'aria-pressed': n === open, onClick: () => onOpen(n) } : {})} {...over(i, of)} aria-label={onOpen ? `${i.name}, ${size(i.bytes)}` : undefined}
                className={`block${n === open ? ' open' : ''}${mostlyFree(i) ? ' waste' : ''}`} style={{ height: hs[n], backgroundColor: i.color }}>
                {hs[n] >= 20 && <span className={hs[n] < 42 ? 'one' : ''}><b>{i.name}</b> <em>{size(i.bytes)}</em></span>}
              </Tag>
            );
          })}
        </div>
        <svg viewBox={`0 0 100 ${TALL}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={`M0 ${top}C50 ${top} 50 0 100 0V${TALL}C50 ${TALL} 50 ${end} 0 ${end}Z`} fill={items[open].color} opacity=".2" />
        </svg>
      </div>
    </div>
  );
}

/** The whole disk, then this app, then one kind of thing, then one of those. */
export default function Flow({ data }) {
  const [kind, setKind] = useState(0);
  const [one, setOne] = useState(0);
  const [tip, over] = useTip();
  const p = diskParts(data);
  const disk = [
    { name: 'Everything else', bytes: p.rest, color: 'var(--rest)' }, { name: 'IPTV Guru', bytes: p.app, color: 'var(--accent-block)', least: 46 },
    ...(p.others ? [{ name: 'Other projects', bytes: p.others, color: 'var(--others)', least: 24 }] : []), { name: 'Free', bytes: p.free, color: 'var(--track)', least: 30 }
  ];
  const k = data.kinds[Math.min(kind, data.kinds.length - 1)];
  const kids = fold(k.kids, 14).map((c) => ({ ...c, color: `color-mix(in oklab, ${hue(k.id)} 78%, var(--ground))` }));
  const at = Math.min(one, kids.length - 1);
  const c = kids[at];
  return (
    <div className="sto-flow" tabIndex={-1}>
      <Lane title="This computer" items={disk} of={data.disk.bytes} open={1} over={over} />
      <Lane title="IPTV Guru" items={data.kinds.map((x) => ({ ...x, color: hue(x.id) }))} of={data.bytes} open={data.kinds.indexOf(k)} onOpen={(n) => { setKind(n); setOne(0); }} over={over} />
      <Lane title={k.name} items={kids} of={k.bytes} open={at} onOpen={setOne} over={over} />
      <section className="sto-one" aria-live="polite">
        <h2>{c.name}</h2>
        <p className="big">{size(c.bytes)}</p>
        <p>{holds(c) || `Part of ${k.name.toLowerCase()}`}</p>
        {c.freeable > 0 && <p className="can">{size(c.freeable)} can be freed</p>}
        <p className="where">{(c.in || k.in) === 'folder' ? <>In the app’s folder<code>{data.folder.path}</code></> : <>In the database{data.database.path && <code>{data.database.path}</code>}</>}</p>
      </section>
      {tip}
    </div>
  );
}
