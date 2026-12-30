import React, { useEffect, useState } from 'react';
import apiClient from '../../../utils/apiClient';
import { count, size } from '../measure';
import { DiskBar, DiskLine, Dot, hue, useTip } from '../parts';

const SQUARE = 100e6;

/** Which computer, and which folder on it. */
export default function Places({ data }) {
  const [tip, over] = useTip();
  const [tv, setTv] = useState(undefined); // undefined: still asking
  useEffect(() => {
    let on = true;
    apiClient.get('/storage/tv-server').then((r) => on && setTv(r.data), () => on && setTv({ unreachable: 'It could not be asked' }));
    return () => { on = false; };
  }, []);
  const stored = data.kinds.filter((k) => k.in === 'database');
  const folder = data.kinds.find((k) => k.in === 'folder').kids.filter((k) => k.in !== 'database');
  const { others } = data.database;
  return (
    <div className="sto-places">
      <section className="sto-computer">
        <div className="sto-row top"><h2>This computer</h2><b className="can">{size(data.disk.free)} free of {size(data.disk.bytes)}</b></div>
        <DiskBar data={data} tall /><DiskLine data={data} />
        <div className="rooms">
          <div>
            <div className="sto-row top"><h3>Database</h3><b>{size(data.database.bytes)}</b></div>
            {data.database.path && <code>{data.database.path}</code>}
            <div className="squares" aria-hidden="true">{stored.flatMap((k) => Array.from({ length: Math.round(k.bytes / SQUARE) }, (_, i) => <i key={k.id + i} style={{ background: hue(k.id) }} {...over(k, data.bytes)} />))}</div>
            <p className="soft">One square is {size(SQUARE)}</p>
            {stored.map((k) => <div className="sto-row" key={k.id}><span><Dot kind={k.id} />{k.name}</span><span>{size(k.bytes)}</span></div>)}
          </div>
          <div>
            <div className="sto-row top"><h3>App folder</h3><b>{size(data.folder.bytes)}</b></div>
            <code>{data.folder.path}</code>
            <div className="bars">{folder.map((k) => <div key={k.name}><div className="sto-row"><span>{k.name}</span><span className="soft">{size(k.bytes)}</span></div><div className="bar" style={{ width: `${(k.bytes / folder[0].bytes) * 100}%` }} /></div>)}</div>
            {others?.count > 0 && <><h3 className="apart">Not IPTV Guru</h3><div className="sto-row"><span>{count(others.count, 'other project’s database', 'other projects’ databases')}</span><span className="soft">{size(others.bytes)}</span></div></>}
          </div>
        </div>
      </section>
      <section className="sto-computer">
        <h2>TV server</h2>
        {tv === undefined && <p className="soft load-late" role="status">Asking it…</p>}
        {tv === null && <p className="soft">There isn’t one. You can set one up on the TV Lists page, so TVs work without this computer.</p>}
        {tv?.unreachable && <p className="soft">{tv.host ? `${tv.host}: ` : ''}{tv.unreachable}</p>}
        {tv?.bytes > 0 && (
          <>
            <p className="soft">{tv.host}</p>
            <div className="sto-disk tall" role="img" aria-label={`${size(tv.free)} free of ${size(tv.bytes)}`}><span className="rest" style={{ flexGrow: tv.bytes - tv.free }} /><span className="free" style={{ flexGrow: tv.free }} /></div>
            <p>{size(tv.free)} free of {size(tv.bytes)}</p>
            <div className="sto-row top apart"><h3>Your TV lists</h3><b>{size(tv.lists)}</b></div>
            <code>~/list-server</code>
          </>
        )}
      </section>
      {tip}
    </div>
  );
}
