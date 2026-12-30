import React, { useState } from 'react';
import { copyToClipboard } from '../../utils/copyToClipboard';

const PATHS = {
  tv: <><rect x="3" y="5" width="18" height="12" rx="2" /><path d="M8 21h8" /></>,
  server: <><rect x="4" y="4" width="16" height="7" rx="2" /><rect x="4" y="13" width="16" height="7" rx="2" /><path d="M8 7.5h.01M8 16.5h.01" strokeWidth="2.6" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  link: <path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M5 12l5 5L19 7" />,
  grip: <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="3" />,
  search: <><circle cx="11" cy="11" r="6" /><path d="M20 20l-4-4" /></>,
  edit: <path d="M4 20l4-1L19 8l-3-3L5 16z" />,
  up: <path d="M6 15l6-6 6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
  dice: <><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M8.7 8.7h.01M15.3 8.7h.01M12 12h.01M8.7 15.3h.01M15.3 15.3h.01" strokeWidth="2.6" /></>,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  sliders: <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4" />,
};
export const Icon = ({ name }) => (
  <svg className="tvl-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[name]}</svg>
);

// Station logos drawn in dark ink need a light plate.
const DARK_INK = /tmsimg\.com\/assets\/s\d+_ll_/;
export function Logo({ src, name }) {
  const [broken, setBroken] = useState(null);
  const ok = src && broken !== src;
  return (
    <span className={`tvl-logo${ok && DARK_INK.test(src) ? ' light' : ''}`} aria-hidden="true">
      {ok ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken(src)} /> : <span>{String(name).slice(0, 4)}</span>}
    </span>
  );
}

export const Loading = ({ label, slim }) => (
  <div className={`tvl-loading${slim ? ' slim' : ''}`} role="status"><i aria-hidden="true" /><span>{label}</span></div>
);

/** One choice of a few, all of them in sight. */
export const Chips = ({ label, options, value, onPick }) => (
  <div className="tvl-chips" role="group" aria-label={label}>
    {options.map((o) => <button key={o} type="button" aria-pressed={o === value} onClick={() => onPick(o)}>{o}</button>)}
  </div>
);

export const Feeds = ({ n }) => (
  <span className={`tvl-feeds${n === 0 ? ' none' : n < 3 ? ' few' : ''}`}>{n === 0 ? 'No feeds' : `${n} feed${n === 1 ? '' : 's'}`}</span>
);

export function Copy({ text, label }) {
  const [state, setState] = useState(null);
  const copy = async () => { setState((await copyToClipboard(text)) ? 'Copied' : 'Select it by hand'); setTimeout(() => setState(null), 1800); };
  return <button type="button" className="tvl-b s" onClick={copy} aria-label={`Copy ${label}`}>{state || 'Copy'}</button>;
}

/** A text box that saves when you leave it or press Enter; Escape puts back what was there. */
export function SaveField({ label, value, onSave, note, ...input }) {
  const [draft, setDraft] = useState(null);
  const save = () => {
    const next = draft?.trim();
    setDraft(null);
    if (next !== undefined && next !== String(value ?? '') && (next || input.optional)) onSave(next);
  };
  const { optional: _optional, ...rest } = input;
  return (
    <label className="tvl-field">
      <span>{label}</span>
      <input {...rest} value={draft ?? value ?? ''} onChange={(e) => setDraft(e.target.value)} onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null); }
        }} />
      {note && <small>{note}</small>}
    </label>
  );
}

/** A button that asks once more before doing something that can't be undone. */
export function Sure({ children, ask, onYes, className = 'tvl-b s' }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className={className} onClick={() => setAsking(true)}>{children}</button>;
  return (
    <span className="tvl-sure" role="group" aria-label={ask}>
      <span>{ask}</span>
      <button type="button" className="tvl-b s bad" autoFocus onClick={() => { setAsking(false); onYes(); }}>{children}</button>
      <button type="button" className="tvl-b s" onClick={() => setAsking(false)}>Cancel</button>
    </span>
  );
}

export function Panel({ title, onClose, children }) {
  return (
    <aside className="tvl-panel" aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="tvl-panel-hd"><h2>{title}</h2><button type="button" className="tvl-ib" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>
      <div className="tvl-panel-bd">{children}</div>
    </aside>
  );
}
