import React, { useMemo, useState } from 'react';
import { getAccountHealth, healthDotClasses, locationLabel } from '../utils';

/**
 * Split view (2026-11-25): servers in a narrow list on the left, the chosen
 * server's card on the right, like a mail app. "Need you" narrows the list to
 * servers with a failing or warning account.
 */
const WORST = ['error', 'warn', 'loading', 'unknown', 'ok'];

export default function ServerSplit({ groups, refreshStatus, testResults, renderSelected }) {
  const [query, setQuery] = useState('');
  const [onlyNeed, setOnlyNeed] = useState(false);
  const [selectedKey, setSelectedKey] = useState(null);

  const rows = useMemo(() => groups.map((g) => {
    const counts = g.sources.reduce((c, s) => { const h = getAccountHealth(s, refreshStatus[s.id], testResults[s.id]); c[h] = (c[h] || 0) + 1; return c; }, {});
    return { g, counts, worst: WORST.find((k) => counts[k]) || 'ok', need: (counts.error || 0) + (counts.warn || 0), place: g.sources.map(locationLabel).find(Boolean) };
  }), [groups, refreshStatus, testResults]);

  const q = query.trim().toLowerCase();
  const shown = rows.filter((r) => (!onlyNeed || r.need) && (!q || r.g.domain.toLowerCase().includes(q)
    || r.g.sources.some((s) => `${s.username || ''} ${s.mac_address || ''} ${s.nickname || ''}`.toLowerCase().includes(q))));
  const selected = (shown.find((r) => r.g.key === selectedKey) || shown[0])?.g || null;
  const needCount = rows.filter((r) => r.need).length;

  return (
    <div className="grid min-h-[60vh] grid-cols-1 overflow-hidden rounded-xl border border-slate-800/80 md:grid-cols-[300px_minmax(0,1fr)]">
      <aside className="flex max-h-[40vh] flex-col border-b border-slate-800 bg-slate-950/60 md:sticky md:top-14 md:max-h-[calc(100vh-7rem)] md:border-b-0 md:border-r">
        <div className="space-y-2 border-b border-slate-800 p-3">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter servers or logins…"
            aria-label="Filter servers or logins"
            className="h-9 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
          />
          <div className="inline-flex overflow-hidden rounded-md border border-slate-700 text-[11px] font-semibold" role="group">
            <button type="button" aria-pressed={!onlyNeed} onClick={() => setOnlyNeed(false)} className={`h-7 px-2.5 ${!onlyNeed ? 'bg-cyan-400/10 text-cyan-200' : 'text-slate-400'}`}>All {rows.length}</button>
            <button type="button" aria-pressed={onlyNeed} onClick={() => setOnlyNeed(true)} className={`h-7 border-l border-slate-700 px-2.5 ${onlyNeed ? 'bg-cyan-400/10 text-cyan-200' : 'text-slate-400'}`}>Need you {needCount}</button>
          </div>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {shown.map(({ g, worst, need, place }) => {
            const on = selected?.key === g.key;
            return (
              <li key={g.key}>
                <button
                  type="button"
                  onClick={() => setSelectedKey(g.key)}
                  aria-current={on || undefined}
                  className={`grid w-full grid-cols-[8px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-slate-900 px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-400/60 ${on ? 'bg-cyan-400/[0.07] shadow-[inset_2px_0_0_#22d3ee]' : 'hover:bg-slate-900/70'}`}
                >
                  <i className={`h-2 w-2 rounded-full ${healthDotClasses[worst].split(' ')[0]}`} />
                  <span className="min-w-0 leading-tight">
                    <b className="block truncate text-[13px] font-semibold text-slate-100">{g.domain}</b>
                    {place && <span className="block truncate text-[11px] text-slate-500">{place}</span>}
                  </span>
                  <span className="text-right font-mono text-[11px] text-slate-400">
                    {g.sources.length}
                    {need > 0 && <span className="block text-red-300">{need} bad</span>}
                  </span>
                </button>
              </li>
            );
          })}
          {!shown.length && <li className="p-4 text-sm text-slate-500">No server matches.</li>}
        </ul>
      </aside>
      <section className="min-w-0 p-3 md:p-4">
        {selected ? renderSelected(selected) : <p className="text-sm text-slate-500">Pick a server on the left.</p>}
      </section>
    </div>
  );
}
