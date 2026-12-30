import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { diskParts, holds, share, size } from './measure';

export const hue = (kind) => `var(--k-${kind})`;
export const Dot = ({ kind }) => <span className="sto-dot" style={{ background: hue(kind) }} aria-hidden="true" />;
export const mostlyFree = (k) => k.freeable > k.bytes / 2;

/** What a block says when pointed at or reached with the keyboard. [node, props for the block] */
export function useTip() {
  const [tip, setTip] = useState(null);
  const over = useCallback((item, of) => {
    const at = (e) => { const box = e.currentTarget.getBoundingClientRect(); setTip({ item, of, x: e.clientX || box.left + box.width / 2, y: e.clientY || box.bottom }); };
    const off = () => setTip(null);
    return { onPointerMove: (e) => { if (e.pointerType !== 'touch') at(e); }, onPointerLeave: off, onFocus: (e) => { if (e.currentTarget.matches(':focus-visible')) at(e); }, onBlur: off };
  }, []);
  const node = tip && (
    <div className="sto-tip" role="presentation" style={{ left: Math.min(tip.x + 14, window.innerWidth - 270), top: tip.y + 130 > window.innerHeight ? tip.y - 100 : tip.y + 16 }}>
      <b>{tip.item.name}</b>
      <span>{size(tip.item.bytes)}, {share(tip.item.bytes, tip.of)}</span>
      {holds(tip.item) && <span>{holds(tip.item)}</span>}
      {tip.item.freeable > 0 && <span>{size(tip.item.freeable)} can be freed</span>}
    </div>
  );
  return [node, over, useCallback(() => setTip(null), [])];
}

/** An element's width, kept current. */
export function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const read = () => setWidth(ref.current?.clientWidth || 0);
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const seen = new ResizeObserver(read);
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, []);
  return [ref, width];
}

export function DiskBar({ data, tall }) {
  const p = diskParts(data);
  return (
    <div className={`sto-disk${tall ? ' tall' : ''}`} role="img" aria-label={`Disk of ${size(data.disk.bytes)}: IPTV Guru ${size(p.app)}, ${p.others ? `other projects’ databases ${size(p.others)}, ` : ''}everything else ${size(p.rest)}, free ${size(p.free)}`}>
      <span className="app" style={{ flexGrow: p.app }} />{p.others > 0 && <span className="others" style={{ flexGrow: p.others }} />}<span className="rest" style={{ flexGrow: p.rest }} /><span className="free" style={{ flexGrow: p.free }} />
    </div>
  );
}

export function DiskLine({ data }) {
  const p = diskParts(data);
  return (
    <ul className="sto-key">
      <li><i className="app" />IPTV Guru {size(p.app)}</li>
      {p.others > 0 && <li><i className="others" />Your other projects’ databases {size(p.others)}</li>}
      <li><i className="rest" />Everything else {size(p.rest)}</li>
      <li><i className="free" /><b>Free {size(p.free)}</b></li>
    </ul>
  );
}
