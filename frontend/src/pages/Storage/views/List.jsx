import React, { Fragment, useState } from 'react';
import { count, fold, holds, size } from '../measure';
import { Dot, hue } from '../parts';

const FIRST = 10;

/** The same numbers as a table: what screen readers and anyone after an exact size want. */
export default function List({ data }) {
  const [open, setOpen] = useState(() => new Set([data.kinds[0].id]));
  const [full, setFull] = useState(() => new Set());
  const flip = (set, id) => set((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const most = Math.max(...data.kinds.map((k) => k.bytes));
  return (
    <>
      <div className="sto-disk tall" aria-hidden="true">{data.kinds.map((k) => <span key={k.id} style={{ flexGrow: k.bytes, background: hue(k.id) }} />)}</div>
      <table className="sto-table">
        <thead><tr><th scope="col">What</th><th scope="col" className="wide share">Share</th><th scope="col" className="wide">Holds</th><th scope="col" className="num">Can be freed</th><th scope="col" className="num">Size</th></tr></thead>
        <tbody>
          {data.kinds.map((k) => {
            const kids = full.has(k.id) ? k.kids : fold(k.kids, FIRST);
            return (
              <Fragment key={k.id}>
                <tr className="kind">
                  <th scope="row"><button type="button" aria-expanded={open.has(k.id)} onClick={() => flip(setOpen, k.id)}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2l4 4-4 4" /></svg><Dot kind={k.id} />{k.name}</button></th>
                  <td className="wide"><div className="bar" style={{ width: `${(k.bytes / most) * 100}%`, background: hue(k.id) }} /></td><td className="wide soft">{k.in === 'folder' ? 'Mostly in the app’s folder' : 'In the database'}</td>
                  <td className="num can">{k.freeable ? size(k.freeable) : ''}</td><td className="num">{size(k.bytes)}</td>
                </tr>
                {open.has(k.id) && kids.map((c, i) => (
                  <tr key={c.name + i}>
                    <td>{c.rest ? <button type="button" className="more" onClick={() => flip(setFull, k.id)}>Show {count(k.kids.length - FIRST + 1, 'smaller one')}</button> : c.name}</td>
                    <td className="wide"><div className="bar thin" style={{ width: `${(c.bytes / most) * 100}%`, background: `color-mix(in oklab, ${hue(k.id)} 65%, var(--ground))` }} /></td><td className="wide soft">{holds(c)}</td>
                    <td className="num can">{c.freeable ? size(c.freeable) : ''}</td><td className="num soft">{size(c.bytes)}</td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
