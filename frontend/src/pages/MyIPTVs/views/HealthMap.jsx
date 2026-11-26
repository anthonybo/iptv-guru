import React, { useMemo, useState } from 'react';
import { getAccountHealth } from '../utils';
import useSourceStats from './useSourceStats';

/**
 * Map view (2026-11-25): every server is a tile. Size is what you choose to
 * compare (accounts, channels, HD, 4K, movies, shows, or Smart: the best
 * account's Top accounts score); colour is always health, the share of its
 * accounts that work. Clicking a tile opens that server's card below the map.
 */
export const MEASURES = [
  { key: 'accounts', label: 'Accounts', of: (s) => 1 },
  { key: 'channels', label: 'Channels', of: (s) => s.channel_count || 0 },
  { key: 'hd', label: 'HD channels', stat: 'hdChannels' },
  { key: 'uhd', label: '4K channels', stat: 'uhdChannels' },
  // vod: which flag says the count is known (stats from routes/sourceStats.js)
  { key: 'movies', label: 'Movies', stat: 'movies', vod: 'moviesCounted' },
  { key: 'series', label: 'TV shows', stat: 'series', vod: 'seriesCounted' },
  { key: 'vod', label: 'Movies + TV', stat: ['movies', 'series'], vod: 'vodCounted' },
  { key: 'uhdVod', label: '4K movies + TV', stat: ['uhdMovies', 'uhdSeries'], vod: 'vodCounted' },
  { key: 'smart', label: 'Smart', smart: true },
];
const ABOUT = {
  smart: 'Sized by the best Top accounts score among its accounts: plays, picture, start time, connections, time left, USA channels and location. Only accounts that played in a test this week have a score.',
  hd: 'Channels with HD, FHD or 1080 in the name.',
  movies: 'Movies each account offers. Counted from the provider in the background, one account a minute; not working accounts are skipped.',
  series: 'TV shows each account offers. Counted from the provider in the background, one account a minute; not working accounts are skipped.',
  vod: 'Movies plus TV shows. Counted from the provider in the background, one account a minute; not working accounts are skipped.',
  uhd: 'Channels with 4K, UHD or 2160p in the name or category.',
  uhdVod: 'Movies and shows with 4K, UHD or 2160p in the title or category.',
};

const statValue = (m, st) => {
  if (!st) return 0;
  return (Array.isArray(m.stat) ? m.stat : [m.stat]).reduce((n, k) => n + (st[k] || 0), 0);
};

/** Value of a measure for one server. Smart is its best account's score (not a sum). */
function valueOf(m, group, stats) {
  if (m.smart) return Math.max(0, ...group.sources.map((s) => stats?.[s.id]?.score ?? 0));
  if (m.of) return group.sources.reduce((n, s) => n + m.of(s), 0);
  return group.sources.reduce((n, s) => n + statValue(m, stats?.[s.id]), 0);
}

// Tile size from the value's share of the largest: a few big tiles, a long tail of small ones.
const spanOf = (v, max) => {
  if (!v || !max) return [1, 1];
  const r = v / max;
  return r >= 0.45 ? [4, 3] : r >= 0.18 ? [3, 2] : r >= 0.07 ? [2, 2] : r >= 0.02 ? [2, 1] : [1, 1];
};
// Smart scores sit close together (76-84 on 2026-11-25), so by share every tile
// came out the same size. Size by rank instead: the best few largest.
const spanByRank = (i, v) => (!v ? [1, 1] : i < 3 ? [4, 3] : i < 9 ? [3, 2] : i < 18 ? [2, 2] : i < 30 ? [2, 1] : [1, 1]);

// Colour from health: the share that works, with failures pulling it red.
const tintOf = (counts, n) => {
  const ok = (counts.ok || 0) / n, bad = (counts.error || 0) / n;
  if (bad >= 0.99) return 'bg-rose-900/90';
  if (ok >= 0.95) return 'bg-emerald-800/90';
  if (ok >= 0.7) return 'bg-teal-700/80';
  if (bad >= 0.5) return 'bg-rose-800/80';
  if (!counts.ok && !counts.error) return 'bg-slate-700/80';
  return 'bg-amber-700/80';
};

const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n.toLocaleString());

export default function HealthMap({ groups, refreshStatus, testResults, renderSelected }) {
  const [measure, setMeasure] = useState(() => { try { return localStorage.getItem('myiptv:map-measure:v1') || 'accounts'; } catch { return 'accounts'; } });
  const m = MEASURES.find((x) => x.key === measure) || MEASURES[0];
  const needsStats = !m.of;
  const { byId: stats, pending, vodPending } = useSourceStats(true);
  const [selectedKey, setSelectedKey] = useState(null);

  const tiles = useMemo(() => {
    const list = groups.map((g) => {
      const counts = g.sources.reduce((c, s) => { const h = getAccountHealth(s, refreshStatus[s.id], testResults[s.id]); c[h] = (c[h] || 0) + 1; return c; }, {});
      // Movies and shows are counted in the background; until one of its accounts is, a 0 means "not counted yet".
      const uncounted = !!m.vod && !!stats && !g.sources.some((s) => stats[s.id]?.[m.vod]);
      return { g, counts, uncounted, value: valueOf(m, g, stats) };
    }).sort((a, b) => b.value - a.value || b.g.sources.length - a.g.sources.length);
    const max = list[0]?.value || 0;
    return list.map((t, i) => ({ ...t, span: m.smart ? spanByRank(i, t.value) : spanOf(t.value, max) }));
  }, [groups, refreshStatus, testResults, m, stats]);

  const pick = (key) => { try { localStorage.setItem('myiptv:map-measure:v1', key); } catch { /* private mode */ } setMeasure(key); };
  const selected = tiles.find((t) => t.g.key === selectedKey)?.g || null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Size by</span>
        <div className="inline-flex flex-wrap overflow-hidden rounded-lg border border-slate-700" role="group" aria-label="Size tiles by">
          {MEASURES.map((x) => (
            <button
              key={x.key}
              type="button"
              aria-pressed={x.key === measure}
              title={ABOUT[x.key]}
              onClick={() => pick(x.key)}
              className={`h-8 border-r border-slate-800 px-3 text-xs font-semibold last:border-r-0 ${x.key === measure ? 'bg-cyan-400/10 text-cyan-200' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'}`}
            >{x.label}</button>
          ))}
        </div>
        <span className="ml-auto flex items-center gap-3 text-[11.5px] text-slate-400">
          <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-emerald-700" />All work</span>
          <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-amber-700" />Some fail</span>
          <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-rose-800" />Mostly failing</span>
          <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-slate-700" />Unknown</span>
        </span>
      </div>
      {needsStats && (!stats || pending > 0) && (
        <p className="text-xs text-slate-400">
          {!stats ? 'Loading counts…' : `Still counting ${pending} of ${Object.keys(stats).length} accounts in the background; tiles grow as they're counted.`}
        </p>
      )}
      {m.vod && stats && pending === 0 && vodPending > 0 && (
        <p className="text-xs text-slate-400">
          Movies and shows are still being counted for {vodPending} working account{vodPending === 1 ? '' : 's'}, about one a minute in the background (it pauses while you test, add or refresh). A tile marked “not counted” isn't empty.
        </p>
      )}

      <div className="grid auto-rows-[56px] grid-flow-dense grid-cols-4 gap-1 sm:grid-cols-8 lg:grid-cols-12">
        {tiles.map(({ g, counts, value, span, uncounted }) => {
          const n = g.sources.length;
          const on = selected?.key === g.key;
          return (
            <button
              key={g.key}
              type="button"
              onClick={() => setSelectedKey(on ? null : g.key)}
              aria-pressed={on}
              title={`${g.domain}: ${n} account${n === 1 ? '' : 's'}, ${counts.ok || 0} working${m.key !== 'accounts' ? ` · ${m.label}: ${m.smart ? (value ? `best ${value}` : 'none verified') : uncounted ? 'not counted yet' : value.toLocaleString()}` : ''}`}
              style={{ gridColumn: `span ${span[0]}`, gridRow: `span ${span[1]}` }}
              className={`relative flex min-w-0 flex-col justify-between overflow-hidden rounded-md px-2.5 py-2 text-left ring-inset transition-[box-shadow,filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${tintOf(counts, n)} ${on ? 'ring-2 ring-cyan-300' : 'ring-1 ring-white/5'} ${!value && m.key !== 'accounts' ? 'opacity-60' : ''}`}
            >
              <b className="truncate text-[12px] font-semibold text-white [text-shadow:0_1px_2px_rgba(0,0,0,.5)]">{g.domain}</b>
              <span className="font-mono text-[11px] font-bold text-white/85">
                {m.key === 'accounts' ? n : m.smart ? (value ? `best ${value}` : '—') : uncounted ? <span className="font-sans font-medium text-white/60">not counted</span> : short(value)}
              </span>
              <span className="absolute inset-x-0 bottom-0 flex h-1" aria-hidden="true">
                {['ok', 'warn', 'unknown', 'loading', 'error'].map((k) => (counts[k] ? <i key={k} style={{ width: `${(counts[k] / n) * 100}%` }} className={k === 'ok' ? 'bg-emerald-300' : k === 'error' ? 'bg-rose-400' : k === 'warn' ? 'bg-amber-300' : 'bg-slate-400'} /> : null))}
              </span>
            </button>
          );
        })}
      </div>

      {selected ? renderSelected(selected) : (
        <p className="text-sm text-slate-500">Click a tile to see that server's accounts.</p>
      )}
    </div>
  );
}
