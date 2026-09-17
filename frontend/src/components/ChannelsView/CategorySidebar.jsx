import React, { useMemo, useState } from 'react';

/**
 * CategorySidebar — left category rail.
 *
 * A flat A–Z checklist of 40+ categories made every one of them cost the
 * same to find, which is wrong twice over: ESPN+ carries 599 channels and
 * BIG BROTHER carries 5, and once you had selected SPORTSNET+ it scrolled
 * out of sight the moment you went looking for the next one. Three changes,
 * all of them about locating a category rather than decorating the list:
 *
 *   1. Sort by size, not just name. The categories worth opening are the
 *      big ones, and alphabetical order hides them behind "24/7 KIDS".
 *   2. A proportional bar behind each row. Relative weight becomes
 *      scannable without reading a single number — this is the count
 *      rendered as length, not ornament.
 *   3. Selected categories pin to the top. Active filters stay visible and
 *      removable while you browse for the next one.
 *
 * Props are unchanged (categories, selectedCategories, onToggle,
 * onClearAll, loading) so the page above needs no rewiring.
 */
const MONO = '"JetBrains Mono", ui-monospace, monospace';

const SORTS = [
  { key: 'size', label: 'Largest' },
  { key: 'name', label: 'A–Z' },
];

const fmtCount = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

const CategoryRow = ({ category, isSelected, onToggle, maxCount }) => {
  // Square-root rather than linear: one 599-channel category would otherwise
  // flatten every other bar to a sliver and the comparison would be lost.
  const ratio = maxCount > 0 ? Math.sqrt(category.count / maxCount) : 0;

  return (
    <button
      type="button"
      onClick={() => onToggle(category.name)}
      title={`${category.name} · ${category.count} ${category.count === 1 ? 'channel' : 'channels'}`}
      aria-pressed={isSelected}
      className={`group/cat relative flex w-full items-center gap-2.5 overflow-hidden rounded-lg py-2 pl-2.5 pr-2 text-left transition-colors ${
        isSelected
          ? 'bg-cyan-500/[0.12] text-cyan-50 ring-1 ring-inset ring-cyan-400/30'
          : 'hover:bg-slate-800/50'
      }`}
    >
      {/* Weight bar — the channel count expressed as length, sitting behind
          the row so it reads as a property of the row and not a widget. */}
      <span
        aria-hidden
        className={`absolute inset-y-0 left-0 -z-0 transition-[width] duration-300 ${
          isSelected ? 'bg-cyan-400/[0.10]' : 'bg-slate-100/[0.035] group-hover/cat:bg-slate-100/[0.06]'
        }`}
        style={{ width: `${Math.max(ratio * 100, 2)}%` }}
      />

      <span
        className={`relative flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-[4px] border transition ${
          isSelected
            ? 'border-cyan-400/60 bg-cyan-500 shadow-[0_1px_6px_-1px_rgba(34,211,238,0.55)]'
            : 'border-slate-700 bg-slate-900/50 group-hover/cat:border-slate-500'
        }`}
      >
        {isSelected && (
          <svg className="h-3 w-3 text-slate-950" fill="none" stroke="currentColor" strokeWidth={3.5} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        )}
      </span>

      <span className={`relative min-w-0 flex-1 truncate text-[13px] ${isSelected ? 'font-medium' : 'text-slate-300 group-hover/cat:text-slate-100'}`}>
        {category.name}
      </span>

      {category.count > 0 && (
        <span
          className={`relative flex-shrink-0 rounded px-1.5 py-0.5 text-[10px] tabular-nums ${
            isSelected ? 'bg-cyan-500/20 text-cyan-200' : 'bg-slate-800/70 text-slate-500 group-hover/cat:text-slate-400'
          }`}
          style={{ fontFamily: MONO }}
        >
          {fmtCount(category.count)}
        </span>
      )}
    </button>
  );
};

const CategorySidebar = ({ categories, selectedCategories, onToggle, onClearAll, loading }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [sortKey, setSortKey] = useState('size');

  const hasSelected = selectedCategories.size > 0;

  const { selected, unselected, maxCount, matchCount } = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const matching = q
      ? categories.filter((c) => c.name.toLowerCase().includes(q))
      : categories;

    const sorted = [...matching].sort((a, b) => (
      sortKey === 'size'
        ? (b.count || 0) - (a.count || 0) || a.name.localeCompare(b.name)
        : a.name.localeCompare(b.name)
    ));

    return {
      // Selected rows are lifted out and pinned; an active filter you cannot
      // see is an active filter you cannot remove.
      selected: sorted.filter((c) => selectedCategories.has(c.name)),
      unselected: sorted.filter((c) => !selectedCategories.has(c.name)),
      maxCount: categories.reduce((m, c) => Math.max(m, c.count || 0), 0),
      matchCount: matching.length,
    };
  }, [categories, selectedCategories, searchTerm, sortKey]);

  return (
    <div className="flex h-full w-72 flex-col border-r border-slate-800/70 bg-slate-950/60">
      <div className="border-b border-slate-800/70 px-4 py-4">
        <div className="mb-3 flex items-center justify-between">
          <h3
            className="text-[11px] font-bold uppercase tracking-[0.3em] text-slate-300"
            style={{ fontFamily: MONO }}
          >
            Categories
          </h3>
          {hasSelected && (
            <button
              onClick={onClearAll}
              className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-cyan-300 transition-colors hover:text-cyan-200"
              style={{ fontFamily: MONO }}
            >
              <svg className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2.4} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
              Clear {selectedCategories.size}
            </button>
          )}
        </div>

        <div className="relative">
          <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
            <svg className="h-4 w-4 text-slate-500" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <input
            type="text"
            placeholder="Filter categories…"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="block w-full rounded-lg border border-slate-800 bg-slate-900/60 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 transition focus:border-cyan-500/60 focus:outline-none focus:ring-2 focus:ring-cyan-500/15"
          />
        </div>

        {/* Sort — the whole point is that "largest first" is what you want
            when hunting a category worth opening. */}
        <div className="mt-3 flex items-center gap-1.5">
          <span className="text-[9.5px] uppercase tracking-[0.18em] text-slate-600" style={{ fontFamily: MONO }}>
            Sort
          </span>
          <div className="flex items-center gap-0.5 rounded-md border border-slate-800 bg-slate-900/60 p-0.5">
            {SORTS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setSortKey(s.key)}
                aria-pressed={sortKey === s.key}
                className={`rounded px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] transition ${
                  sortKey === s.key
                    ? 'bg-cyan-500/15 text-cyan-200'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
                style={{ fontFamily: MONO }}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-1.5">
        {loading && categories.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <div className="inline-block h-7 w-7 animate-spin rounded-full border-2 border-slate-700 border-t-cyan-400"></div>
            <p className="mt-3 text-xs text-slate-500" style={{ fontFamily: MONO }}>Loading…</p>
          </div>
        ) : matchCount === 0 ? (
          <div className="px-4 py-10 text-center">
            <svg className="mx-auto h-10 w-10 text-slate-700" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <p className="mt-3 text-sm text-slate-500">
              {searchTerm ? `No category matches “${searchTerm}”` : 'No categories available'}
            </p>
          </div>
        ) : (
          <div className="px-2">
            {selected.length > 0 && (
              <>
                <div className="flex items-center gap-2 px-1.5 pb-1 pt-1">
                  <span className="text-[9.5px] uppercase tracking-[0.2em] text-cyan-400/80" style={{ fontFamily: MONO }}>
                    Active
                  </span>
                  <span className="h-px flex-1 bg-cyan-500/20" />
                </div>
                <div className="space-y-px">
                  {selected.map((category) => (
                    <CategoryRow
                      key={category.name}
                      category={category}
                      isSelected
                      onToggle={onToggle}
                      maxCount={maxCount}
                    />
                  ))}
                </div>
                {unselected.length > 0 && (
                  <div className="flex items-center gap-2 px-1.5 pb-1 pt-3">
                    <span className="text-[9.5px] uppercase tracking-[0.2em] text-slate-600" style={{ fontFamily: MONO }}>
                      All categories
                    </span>
                    <span className="h-px flex-1 bg-slate-800" />
                  </div>
                )}
              </>
            )}

            <div className="space-y-px">
              {unselected.map((category) => (
                <CategoryRow
                  key={category.name}
                  category={category}
                  isSelected={false}
                  onToggle={onToggle}
                  maxCount={maxCount}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-slate-800/70 bg-slate-950/60 px-4 py-3">
        <p className="text-[10px] uppercase tracking-[0.16em] text-slate-500" style={{ fontFamily: MONO }}>
          {searchTerm
            ? `${matchCount} of ${categories.length} shown`
            : `${categories.length} ${categories.length === 1 ? 'category' : 'categories'}`}
          {hasSelected && <span className="text-cyan-400"> · {selectedCategories.size} active</span>}
        </p>
      </div>
    </div>
  );
};

export default CategorySidebar;
