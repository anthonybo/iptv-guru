import React, { useEffect, useRef, useState } from 'react';

/**
 * Search plus the filter dropdowns (Category, Account, Guide ID, Feed health),
 * each listing its values with how many channel copies they hold. Counts come
 * from the server and are left out when they could not be counted in time.
 */

const Chevron = () => (
  <svg className="w-3 h-3 text-slate-400" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden>
    <path d="M6 9l6 6 6-6" />
  </svg>
);
const SearchIcon = ({ className = 'w-4 h-4' }) => (
  <svg className={`${className} text-slate-400`} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden>
    <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" />
  </svg>
);

export const HEALTH_LABELS = { ok: 'Plays', slow: 'Plays, slow to start', failed: 'Failed', untested: 'Not tested yet' };
const GUIDE_LABELS = { has: 'Has a guide ID', missing: 'No guide ID' };

function Menu({ label, count, active, children, width = 'w-80', onOpen }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => { if (!v && onOpen) onOpen(); return !v; })}
        className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-md border text-[12.5px] transition focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50 ${
          active ? 'border-cyan-500/40 bg-cyan-500/[0.08] text-cyan-100' : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:text-slate-100'
        }`}
      >
        {label}
        {count != null && <span className={`font-mono text-[11px] tabular-nums ${active ? 'text-cyan-300' : 'text-slate-400'}`}>{count}</span>}
        <Chevron />
      </button>
      {open && (
        <div role="dialog" aria-label={`${label} filter`} className={`absolute left-0 top-full mt-1.5 z-30 ${width} max-h-[60vh] overflow-auto rounded-xl border border-slate-700/80 bg-slate-900 p-2 shadow-[0_18px_40px_-12px_rgba(0,0,0,0.7)]`}>
          {children}
        </div>
      )}
    </div>
  );
}

function Option({ checked, onChange, children, count, note }) {
  return (
    <label className="flex items-center gap-2.5 h-8 pointer-coarse:h-11 px-2 rounded-md text-[13px] text-slate-200 hover:bg-slate-800/70 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={onChange} className="accent-cyan-400" />
      <span className="truncate">{children}</span>
      {note && <span className="text-[11px] text-slate-400 truncate">{note}</span>}
      <span className="ml-auto font-mono text-[11px] tabular-nums text-slate-400">{count == null ? '' : count.toLocaleString()}</span>
    </label>
  );
}

const Section = ({ children }) => <div className="px-2 pt-2.5 pb-1 font-mono text-[9.5px] font-bold uppercase tracking-[0.2em] text-slate-400">{children}</div>;
const Note = ({ children }) => <p className="px-2 pt-2 pb-1 text-[11.5px] leading-snug text-slate-400">{children}</p>;

export default function FacetBar({ c }) {
  const f = c.facets;
  const counted = (list, key = 'name') => new Map((list || []).map((x) => [String(x[key]), x.count]));
  const catCounts = counted(f?.categories);
  const accounts = f?.accounts || [];
  const accCounts = counted(accounts, 'id');
  const catList = c.categoryOptions ?? (f?.categories || []);
  const selectedNotListed = c.categories.filter((x) => !catList.some((y) => y.name === x));

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <label className="relative flex items-center w-[360px] max-w-full">
        <span className="absolute left-3"><SearchIcon /></span>
        <input
          type="search"
          value={c.search}
          onChange={(e) => c.setSearch(e.target.value)}
          placeholder="Search every account's channels…"
          aria-label="Search channels"
          className="w-full h-9 pl-9 pr-3 rounded-md border border-slate-800 bg-slate-900/60 text-[13px] text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-cyan-500/50 focus:shadow-[0_0_0_3px_rgba(34,211,238,0.08)]"
        />
      </label>

      <Menu onOpen={c.refreshFacets} label="Category" count={c.categories.length ? c.categories.length : null} active={c.categories.length > 0} width="w-[340px]">
        <label className="relative flex items-center mb-1">
          <span className="absolute left-2.5"><SearchIcon className="w-3.5 h-3.5" /></span>
          <input
            value={c.categoryQuery}
            onChange={(e) => c.setCategoryQuery(e.target.value)}
            placeholder="Search categories"
            aria-label="Search categories"
            className="w-full h-8 pl-8 pr-2 rounded-md border border-slate-700 bg-slate-950 text-[12.5px] text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-cyan-500/50"
          />
        </label>
        {c.categories.length > 0 && !c.categoryQuery && (
          <>
            <Section>Selected</Section>
            {c.categories.map((name) => <Option key={name} checked onChange={() => c.toggleCategory(name)} count={catCounts.get(name)}>{name}</Option>)}
          </>
        )}
        <Section>{c.categoryQuery ? `Matching “${c.categoryQuery}”` : `All ${catList.length.toLocaleString()} categories · most channels first`}</Section>
        {catList.filter((x) => c.categoryQuery || !c.categories.includes(x.name)).map((x) => (
          <Option key={x.name} checked={c.categories.includes(x.name)} onChange={() => c.toggleCategory(x.name)} count={x.count}>{x.name || '(no category)'}</Option>
        ))}
        {!catList.length && (
          <Note>
            {c.facetsLoading || (c.categoryQuery && c.categoryOptions == null)
              ? 'Counting…'
              : f && f.categories == null && !c.categoryQuery
                ? 'Too many matches to count in time. Type part of a category name to find it.'
                : 'No categories match.'}
          </Note>
        )}
        {selectedNotListed.length > 0 && c.categoryQuery && <Note>{selectedNotListed.length} selected categor{selectedNotListed.length === 1 ? 'y' : 'ies'} not shown.</Note>}
      </Menu>

      <Menu onOpen={c.refreshFacets} label="Account" count={c.sources.length ? c.sources.length : null} active={c.sources.length > 0} width="w-[360px]">
        {accounts.length === 0 && (
          <Note>{c.facetsLoading ? 'Counting…' : f && f.accounts == null ? 'Too many matches to count in time. Narrow the search first.' : 'No accounts carry these channels.'}</Note>
        )}
        {accounts.map((a) => (
          <Option key={a.id} checked={c.sources.includes(a.id)} onChange={() => c.toggleSource(a.id)} count={accCounts.get(String(a.id))} note={a.host}>{a.name}</Option>
        ))}
      </Menu>

      <Menu onOpen={c.refreshFacets} label="Guide ID" active={!!c.guide} width="w-64">
        {['has', 'missing'].map((g) => (
          <Option key={g} checked={c.guide === g} onChange={() => c.setGuide(c.guide === g ? null : g)} count={f?.guide ? f.guide[g] : null}>{GUIDE_LABELS[g]}</Option>
        ))}
        {!f?.guide && <Note>Counted once a search or filter narrows the list.</Note>}
      </Menu>

      <Menu onOpen={c.refreshFacets} label="Feed health" count={c.health.length ? c.health.length : null} active={c.health.length > 0} width="w-72">
        {['ok', 'slow', 'failed', 'untested'].map((h) => (
          <Option key={h} checked={c.health.includes(h)} onChange={() => c.toggleHealth(h)} count={f?.health ? f.health[h] : null}>{HEALTH_LABELS[h]}</Option>
        ))}
        <Note>From tests run on this page. Select channels and press Test feeds to test more.</Note>
      </Menu>

    </div>
  );
}

/** Removable pills for the active filters, with Clear all. */
export function ActiveFilters({ c }) {
  const names = new Map((c.facets?.accounts || []).map((a) => [a.id, a.name]));
  const pills = [
    ...c.categories.map((v) => ({ key: `c:${v}`, text: `Category: ${v || '(none)'}`, remove: () => c.toggleCategory(v) })),
    ...c.sources.map((v) => ({ key: `a:${v}`, text: `Account: ${names.get(v) || `#${v}`}`, remove: () => c.toggleSource(v) })),
    ...(c.guide ? [{ key: 'g', text: GUIDE_LABELS[c.guide], remove: () => c.setGuide(null) }] : []),
    ...c.health.map((v) => ({ key: `h:${v}`, text: `Feed: ${HEALTH_LABELS[v].toLowerCase()}`, remove: () => c.toggleHealth(v) })),
  ];
  if (!pills.length) return null;
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.2em] text-slate-400 mr-1">Filters</span>
      {pills.map((p) => (
        <span key={p.key} className="inline-flex items-center h-7 pl-2.5 pr-1 rounded-full border border-cyan-500/35 bg-cyan-500/[0.08] text-[12px] text-cyan-100">
          <span className="truncate max-w-[260px]">{p.text}</span>
          <button type="button" onClick={p.remove} aria-label={`Remove ${p.text}`} className="ml-1 w-5 h-5 grid place-items-center rounded-full hover:bg-cyan-500/20">
            <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M6 18L18 6" /></svg>
          </button>
        </span>
      ))}
      <button type="button" onClick={c.clearAll} className="ml-1 h-7 px-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 hover:text-slate-200">Clear all</button>
    </div>
  );
}
