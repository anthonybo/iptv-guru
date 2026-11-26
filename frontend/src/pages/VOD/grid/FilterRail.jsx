import React from 'react';

/**
 * The grid's filter rail (2026-11-25): one choice per group, since the catalog
 * filters by one genre, one service and one release range at a time. Counts
 * are the catalog's, across all accounts (not only the ones that play).
 */
export const SERVICES = ['Netflix', 'Disney+', 'Max', 'Prime Video', 'Hulu', 'Apple TV+', 'Paramount+', 'Peacock', 'Starz', 'AMC+', 'Discovery+', 'Showtime', 'Crunchyroll', 'BritBox'];
const YEAR = new Date().getFullYear();
export const RELEASED = [
  { key: 'new', label: `${YEAR - 1}–${YEAR}`, yearFrom: YEAR - 1 },
  { key: '2020s', label: `2020–${YEAR - 2}`, yearFrom: 2020, yearTo: YEAR - 2 },
  { key: '2010s', label: '2010s', yearFrom: 2010, yearTo: 2019 },
  { key: '2000s', label: '2000s', yearFrom: 2000, yearTo: 2009 },
  { key: 'older', label: 'Older', yearTo: 1999 },
];
export const releasedKey = (q) => RELEASED.find((r) => (r.yearFrom || null) === (q.yearFrom || null) && (r.yearTo || null) === (q.yearTo || null))?.key || null;

function Group({ title, children }) {
  return (
    <fieldset className="mb-5">
      <legend className="mb-1.5 text-[12.5px] font-semibold text-white/60">{title}</legend>
      <div className="flex flex-col">{children}</div>
    </fieldset>
  );
}

function Opt({ on, label, count, onClick }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={`flex h-8 items-center gap-2.5 rounded-md px-2 text-left text-[13.5px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${on ? 'bg-white/10 font-semibold text-white' : 'text-white/75 hover:bg-white/5 hover:text-white'}`}
    >
      <span className={`h-3.5 w-3.5 flex-none rounded-full border ${on ? 'border-[5px] border-white' : 'border-white/40'}`} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count != null && <span className="font-mono text-[11px] text-white/35">{count.toLocaleString()}</span>}
    </button>
  );
}

// One account's own categories (the provider's folders), as the old browse page had.
// These read that account's rows directly, so they show everything it carries.
function AccountPicker({ query, categories, onChange }) {
  const accounts = [...new Map(categories.map((c) => [c.source_id, { id: c.source_id, name: c.source_nickname || c.source_name }])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const cats = categories.filter((c) => String(c.source_id) === String(query.sourceId || ''));
  if (!accounts.length) return null;
  const sel = 'h-9 w-full rounded-md border border-white/15 bg-[#15181f] px-2 text-[13px] text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60';
  return (
    <Group title="One account's folders">
      <select aria-label="Account" value={query.sourceId || ''} onChange={(e) => onChange({ sourceId: e.target.value || null, categoryId: null })} className={sel}>
        <option value="">All accounts</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      {query.sourceId && (
        <select aria-label="Folder" value={query.categoryId || ''} onChange={(e) => onChange({ categoryId: e.target.value || null })} className={`${sel} mt-2`}>
          <option value="">All folders</option>
          {cats.map((c) => <option key={c.provider_category_id} value={c.provider_category_id}>{c.name}{c.item_count != null ? ` · ${c.item_count}` : ''}</option>)}
        </select>
      )}
    </Group>
  );
}

export default function FilterRail({ query, genres, categories = [], onChange }) {
  const rel = releasedKey(query);
  return (
    <aside className="hidden w-[230px] flex-none self-start overflow-y-auto py-5 pl-10 pr-3 lg:sticky lg:top-[64px] lg:block lg:max-h-[calc(100vh-64px)]" aria-label="Filters">
      <Group title="Genre">
        <div role="radiogroup" aria-label="Genre" className="flex flex-col">
          <Opt on={!query.genre} label="Any" onClick={() => onChange({ genre: null })} />
          {genres.slice(0, 16).map((g) => <Opt key={g.genre} on={query.genre === g.genre} label={g.genre} count={g.count} onClick={() => onChange({ genre: g.genre })} />)}
        </div>
      </Group>
      <Group title="Streaming service">
        <div role="radiogroup" aria-label="Streaming service" className="flex flex-col">
          <Opt on={!query.service} label="Any" onClick={() => onChange({ service: null })} />
          {SERVICES.map((s) => <Opt key={s} on={query.service === s} label={s} onClick={() => onChange({ service: s })} />)}
        </div>
      </Group>
      <AccountPicker query={query} categories={categories} onChange={onChange} />
      <Group title="Released">
        <div role="radiogroup" aria-label="Released" className="flex flex-col">
          <Opt on={!rel && !query.yearFrom && !query.yearTo} label="Any" onClick={() => onChange({ yearFrom: null, yearTo: null })} />
          {RELEASED.map((r) => <Opt key={r.key} on={rel === r.key} label={r.label} onClick={() => onChange({ yearFrom: r.yearFrom || null, yearTo: r.yearTo || null })} />)}
        </div>
      </Group>
    </aside>
  );
}
