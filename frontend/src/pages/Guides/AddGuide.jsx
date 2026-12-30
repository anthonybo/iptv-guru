import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chips, Icon } from '../TvLists/parts';
import { errorText } from '../TvLists/api';
import { checkGuide } from './useGuides';
import { Bar, Flag, Logos } from './bits';
import { grouped, KINDS } from './kinds';
import { channels, count, from, size, until } from './say';

/** "PlutoTV/gb.xml.gz" -> "PlutoTV gb": a file name of a letter or two says too little alone. */
function nameOf(url) {
  try {
    const u = new URL(url);
    const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean);
    const file = (parts.pop() || '').replace(/\.xml(\.gz)?$|\.gz$/i, '');
    return (file.length < 4 && parts.length ? `${parts.pop()} ${file}` : file).replace(/[-_]+/g, ' ').trim() || u.host;
  } catch { return ''; }
}

/** Your own guide: paste a link, see what is in it, add it. Opens in place. */
function OwnGuide({ options, onAdd }) {
  const [step, setStep] = useState(null); // null closed, 'link', 'reading', 'found'
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [found, setFound] = useState(null);
  const [problem, setProblem] = useState(null);
  const [saving, setSaving] = useState(false);
  const reading = useRef(null);
  useEffect(() => () => reading.current?.abort(), []);

  const close = () => { reading.current?.abort(); setStep(null); setUrl(''); setFound(null); setProblem(null); };
  const read = async (link) => {
    const wanted = link.trim();
    if (!wanted) return;
    const ac = new AbortController();
    reading.current?.abort();
    reading.current = ac;
    setProblem(null); setStep('reading');
    try {
      const said = await checkGuide(wanted, ac.signal);
      if (ac.signal.aborted) return;
      setFound(said); setName(options.find((o) => o.url === said.url)?.title || nameOf(said.url)); setStep('found');
    } catch (e) { if (!ac.signal.aborted) { setProblem(errorText(e)); setStep('link'); } }
  };
  const add = async () => { setSaving(true); const ok = await onAdd(found.url, name.trim() || nameOf(found.url), name.trim()); setSaving(false); if (ok) close(); };

  if (!step) {
    return (
      <button type="button" className="gd-offer own" onClick={() => setStep('link')}>
        <Flag icon="link" /><span className="tvl-t"><b>Your own guide</b><small>Paste a link to any TV guide</small></span><span className="tvl-add"><Icon name="plus" /></span>
      </button>
    );
  }
  return (
    <form className="gd-own" onSubmit={(e) => { e.preventDefault(); if (step === 'found') add(); else read(url); }}>
      <div className="gd-own-hd"><b>Your own guide</b><button type="button" className="tvl-ib" onClick={close} aria-label="Close"><Icon name="x" /></button></div>
      <div className="gd-link">
        <label className="tvl-search"><Icon name="link" /><input autoFocus type="text" inputMode="url" autoComplete="off" spellCheck="false" aria-label="Link to the guide" placeholder="https://…/guide.xml.gz" value={url} readOnly={step === 'reading'}
          onChange={(e) => { setUrl(e.target.value); setProblem(null); if (step === 'found') setStep('link'); }}
          onPaste={(e) => { const text = e.clipboardData.getData('text').trim(); if (/^https?:\/\/\S+$/.test(text)) { e.preventDefault(); setUrl(text); read(text); } }} /></label>
        {step === 'link' && <button type="submit" className="tvl-b go" disabled={!url.trim()}>Check</button>}
      </div>
      {step === 'link' && !problem && <p className="tvl-note">An XMLTV file, ending in .xml or .xml.gz. Many providers have one of their own.</p>}
      {problem && <p className="tvl-note bad" role="alert">{problem}</p>}
      {step === 'reading' && <div className="gd-reading" role="status"><span>Reading it. A large guide takes about a minute.</span><Bar /></div>}
      {step === 'found' && (
        <div className="gd-found">
          <Contents found={found} />
          <label className="tvl-field"><span>Name</span><input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label>
          <div className="tvl-row"><button type="submit" className="tvl-b go" disabled={saving}>Add to my guides</button><button type="button" className="tvl-b" onClick={close}>Cancel</button></div>
        </div>
      )}
    </form>
  );
}

const adds = (o) => (o.adds ? `Adds ${count(o.adds)} of your channels` : o.adds === 0 ? 'None of your channels' : null);

/** What a guide's file holds, once read. */
function Contents({ found }) {
  return (
    <>
      <p className="gd-has"><b>{count(found.used)}</b> of your channels{found.added < found.used && `, ${count(found.added)} of them without a guide now`}</p>
      <p className="tvl-note">{channels(found.channels)} in all. {until(found.until)}.</p>
      {found.used === 0 && <p className="tvl-note warn">None of your channels point to this guide by themselves. You can still pick it by hand for a channel.</p>}
      {found.logos?.length ? <Logos logos={found.logos} /> : <p className="tvl-note">{found.sample.slice(0, 6).join(', ')}</p>}
    </>
  );
}

const seen = new Map(); // guides read since the page was loaded

/** What is in one guide on offer, read when it is opened, and the button that adds it. */
function Look({ guide, title, onAdd }) {
  const [found, setFound] = useState(seen.get(guide.url) || null);
  const [problem, setProblem] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (seen.has(guide.url)) return undefined;
    const ac = new AbortController();
    checkGuide(guide.url, ac.signal).then((said) => { seen.set(guide.url, said); if (!ac.signal.aborted) setFound(said); })
      .catch((e) => { if (!ac.signal.aborted) setProblem(errorText(e)); });
    return () => ac.abort();
  }, [guide.url]);
  const add = async () => { setSaving(true); if (!await onAdd(guide.url, title)) setSaving(false); };
  return (
    <div className="gd-look">
      {found ? <Contents found={found} />
        : problem ? <p className="tvl-note bad" role="alert">{problem}</p>
          : <div className="gd-reading" role="status"><span>Reading what is in it{guide.bytes ? ` (${size(guide.bytes)})` : ''}. A large guide takes about a minute.</span><Bar /></div>}
      <div className="tvl-row"><button type="button" className="tvl-b go" disabled={saving} onClick={add}>Add {title}</button></div>
    </div>
  );
}

/** One country or service. Opening it shows what is in it; only the button inside adds it. */
function Offer({ group, open, onOpen, onAdd }) {
  const { title, country, guides } = group;
  const names = guides.map((o) => from(o.url));
  const [picked, setPicked] = useState(null);
  const guide = guides[Math.max(0, names.indexOf(picked))];
  return (
    <li>
      <button type="button" className="gd-offer" aria-expanded={open} onClick={onOpen}>
        <Flag country={country} /><span className="tvl-t"><b>{title}</b><small>{[adds(guides[0]), guides.length > 1 ? `${guides.length} guides` : names[0]].filter(Boolean).join(', ')}</small></span>
        <span className="gd-open"><Icon name={open ? 'up' : 'down'} /></span>
      </button>
      {open && <div className="gd-inside">
        {guides.length > 1 && <Chips label={`Guides for ${title}`} options={names} value={from(guide.url)} onPick={setPicked} />}
        <Look key={guide.url} guide={guide} title={title} onAdd={onAdd} />
      </div>}
    </li>
  );
}

/** The left shelf: your own link first, then the guides on offer by kind and part of the world. */
export default function AddGuide({ options, onAdd }) {
  const [find, setFind] = useState('');
  const [picked, setPicked] = useState(null);
  const [open, setOpen] = useState(null); // one at a time: opening one reads its file
  const groups = useMemo(() => grouped(options), [options]);
  const kinds = KINDS.filter((k) => groups.some(k.has));
  const kind = kinds.find((k) => k.name === picked) || kinds[0];
  const wanted = find.trim().toLowerCase();
  const shown = wanted ? groups.filter((g) => `${g.title} ${g.guides.map((o) => from(o.url)).join(' ')}`.toLowerCase().includes(wanted)) : kind ? kind.list(groups) : [];
  return (
    <section className="tvl-col tvl-from" aria-label="Add a guide">
      <div className="tvl-hd"><h2>Add a guide</h2></div>
      <div className="tvl-sc gd-pad">
        <OwnGuide options={options} onAdd={onAdd} />
        <div className="gd-find">
          <label className="tvl-search"><Icon name="search" /><input type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search guides" placeholder={`Search all ${groups.length} countries and services`} /></label>
          {!wanted && kinds.length > 1 && <Chips label="Kind of guide" options={kinds.map((k) => k.name)} value={kind.name} onPick={setPicked} />}
        </div>
        <ul>{shown.map((g) => <Offer key={g.key} group={g} open={open === g.key} onOpen={() => setOpen(open === g.key ? null : g.key)} onAdd={onAdd} />)}</ul>
        {!shown.length && <p className="tvl-note gd-none">{wanted ? `No guide called "${find}". If you have a link to one, paste it above.` : 'You have every guide on offer.'}</p>}
      </div>
    </section>
  );
}
