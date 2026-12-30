import React, { useMemo, useState } from 'react';
import { blocks, fold, size } from '../measure';
import { DiskBar, DiskLine, Dot, hue, mostlyFree, useTip, useWidth } from '../parts';

const HEAD = 30;

/** Everything as blocks, to scale; one kind opens to fill the map. */
export default function BlockMap({ data }) {
  const [open, setOpen] = useState(null);
  const [ref, width] = useWidth();
  const [tip, over, hide] = useTip();
  const kind = data.kinds.find((k) => k.id === open);
  const tall = width < 600 ? 480 : 560;
  const go = (id) => { hide(); setOpen(id); };
  const drawn = useMemo(() => {
    if (!width) return [];
    if (kind) return blocks(fold(kind.kids, width < 600 ? 14 : 40), 0, 0, width, tall).map((b) => ({ ...b, kind, of: kind.bytes }));
    return blocks(data.kinds, 0, 0, width, tall).flatMap((k) => [
      { item: k.item, x: k.x, y: k.y, w: k.w, h: HEAD, kind: k.item, head: true, of: data.bytes },
      ...blocks(fold(k.item.kids, width < 600 ? 7 : 16), k.x, k.y + HEAD, k.w, k.h - HEAD).map((b) => ({ ...b, kind: k.item, of: data.bytes }))
    ]);
  }, [data, kind, width, tall]);
  return (
    <>
      <div className="sto-whole"><DiskBar data={data} /><DiskLine data={data} /></div>
      <p className="sto-crumb">{kind ? <><button type="button" onClick={() => go(null)}>Everything</button><span aria-hidden="true">/</span><span>{kind.name}, {size(kind.bytes)}</span></> : <span>Everything, to scale. Click a block to look inside.</span>}</p>
      <div className="sto-mapped">
        <div className="sto-map" ref={ref} style={{ height: tall }}>
          {drawn.map((b) => {
            const Tag = kind ? 'div' : 'button';
            const named = b.head || (b.w > 66 && b.h > 34);
            return (
              <Tag key={`${b.kind.id}${b.head ? '' : b.item.name}`} {...over(b.item, b.of)} {...(kind ? {} : { type: 'button', onClick: () => go(b.kind.id), tabIndex: b.head ? 0 : -1, 'aria-label': `${b.item.name}, ${size(b.item.bytes)}` })}
                className={`block${b.head ? ' head' : ''}${mostlyFree(b.item) ? ' waste' : ''}${b.w > 250 && b.h > 120 ? ' large' : ''}`}
                style={{ left: b.x, top: b.y, width: Math.max(1, b.w - 2), height: Math.max(1, b.h - 2), backgroundColor: b.head ? hue(b.kind.id) : `color-mix(in oklab, ${hue(b.kind.id)} 60%, var(--ground))` }}>
                {named && <><b>{b.item.name}</b>{(b.head ? b.w > 150 : b.h > 46) && <span>{size(b.item.bytes)}</span>}</>}
              </Tag>
            );
          })}
        </div>
        <ul className="sto-names">
          {(kind ? fold(kind.kids, 12) : data.kinds).map((k) => (
            <li key={k.name}>{kind ? <div><Dot kind={kind.id} /><span>{k.name}</span><span>{size(k.bytes)}</span></div> : <button type="button" onClick={() => go(k.id)}><Dot kind={k.id} /><span>{k.name}</span><span>{size(k.bytes)}</span></button>}</li>
          ))}
        </ul>
      </div>
      {tip}
    </>
  );
}
