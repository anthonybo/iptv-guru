import React, { useEffect, useRef, useState } from 'react';
import { formatWhen, initials, parseChannelName } from '../../utils/channelName';
import { copyKey } from './hooks/useCatalog';
import CatalogPhoneRow from './CatalogPhoneRow';
import useMediaQuery, { PHONE_QUERY } from '../../hooks/useMediaQuery';

/**
 * Every account copy as a row: the channel's own name with its tags (the raw
 * provider name under it), the account, category, the last real test result,
 * and Preview / Test / Play. Sortable headers; more rows load on scroll.
 */
const ago = (at) => {
  if (!at) return '—';
  const s = Math.max(0, (Date.now() - new Date(at).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

const Tag = ({ children, tone = 'plain', title }) => {
  const tones = {
    plain: 'border-slate-700 text-slate-400 bg-slate-900',
    quality: 'border-cyan-500/25 text-cyan-200 bg-slate-900',
    stale: 'border-amber-500/40 text-amber-200 bg-amber-500/10',
  };
  return <span title={title} className={`inline-flex flex-none items-center whitespace-nowrap h-[18px] px-1.5 rounded font-mono text-[9.5px] font-bold tracking-[0.08em] border ${tones[tone]}`}>{children}</span>;
};

export function Feed({ row, testing }) {
  if (testing) return <span className="font-mono text-[11.5px] text-cyan-300">Testing…</span>;
  if (row.feedStatus === 'ok') return <span className="font-mono text-[11.5px] text-emerald-300">Plays</span>;
  if (row.feedStatus === 'slow') return <span className="font-mono text-[11.5px] text-amber-300" title="Answered, but slowly">Slow · {(row.responseMs / 1000).toFixed(1)} s</span>;
  if (row.feedStatus === 'failed') return <span className="font-mono text-[11.5px] text-rose-300 truncate block max-w-[220px]" title={row.feedError || ''}>{row.feedError || 'Failed'}</span>;
  return <span className="font-mono text-[11.5px] text-slate-400">Not tested</span>;
}

const SortHead = ({ label, k, sort, onSort, className = '' }) => (
  <th className={`px-2.5 py-2.5 text-left ${className}`} aria-sort={sort.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
    <button type="button" onClick={() => onSort(k)} className={`whitespace-nowrap font-mono text-[10px] font-bold uppercase tracking-[0.16em] hover:text-slate-200 ${sort.key === k ? 'text-cyan-300' : 'text-slate-400'}`}>
      <span className="inline-flex items-center gap-1">{label}{sort.key === k && (
        <svg className={`w-3 h-3 ${sort.dir === 'asc' ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
      )}</span>
    </button>
  </th>
);
const Head = ({ children, className = '' }) => <th className={`px-2.5 py-2.5 text-left font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 ${className}`}>{children}</th>;

const Btn = ({ children, tone = 'ghost', ...props }) => {
  const tones = {
    ghost: 'border-slate-800 text-slate-300 hover:border-slate-600 hover:text-slate-100',
    play: 'border-emerald-500/50 bg-emerald-500/[0.12] text-emerald-100 hover:bg-emerald-500/20',
    plain: 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500',
  };
  return <button type="button" {...props} className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border font-mono text-[9.5px] font-bold uppercase tracking-[0.14em] transition disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50 ${tones[tone]}`}>{children}</button>;
};

// A provider's logo, or the channel's initials when it has none or it fails to load.
function Logo({ src, name }) {
  const [broken, setBroken] = useState(false);
  if (src && !broken) {
    return <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} className="w-8 h-8 flex-none rounded-md object-contain bg-slate-900 border border-slate-800" />;
  }
  return <span aria-hidden className="w-8 h-8 flex-none grid place-items-center rounded-md bg-slate-900 border border-slate-800 font-mono text-[10px] font-bold text-slate-400">{initials(name)}</span>;
}

const Row = React.memo(function Row({ row, checked, testing, busy, onToggle, onPreview, onTest, onPlay }) {
  const n = parseChannelName(row.name);
  const tested = row.feedStatus === 'ok' || row.feedStatus === 'slow';
  return (
    <tr className={`border-b border-slate-800/70 ${checked ? 'bg-cyan-500/[0.05]' : 'hover:bg-slate-900/50'}`}>
      <td className="pl-3 pr-1 py-2 w-8"><input type="checkbox" checked={checked} onChange={() => onToggle(copyKey(row))} aria-label={`Select ${n.name} on ${row.sourceName}`} className="accent-cyan-400" /></td>
      <td className="px-2.5 py-2 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Logo src={row.logo || n.logo} name={n.name} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-semibold text-[13.5px] text-slate-100 truncate">{n.name}</span>
              {n.region && <Tag>{n.region}</Tag>}
              {n.quality && <Tag tone="quality">{n.quality}</Tag>}
              {n.label && n.label !== n.name && <Tag>{n.label}</Tag>}
              {n.stale && <Tag tone="stale" title={`This event slot is still named for ${formatWhen(n.when)}; it no longer says what is on.`}>STALE SLOT</Tag>}
            </div>
            {n.raw !== n.name && <div className="font-mono text-[10.5px] text-slate-400 truncate max-w-[420px]" title={n.raw}>{n.raw}</div>}
          </div>
        </div>
      </td>
      <td className="px-2.5 py-2">
        <div className="font-mono text-[11.5px] text-slate-300 truncate max-w-[180px]" title={row.sourceName}>{row.host || row.sourceName}</div>
        {/* Copies on one server differ only by account: its number always, its name when it is more than the URL. */}
        <div className="text-[11px] text-slate-400 truncate max-w-[180px]">
          <span className="font-mono">#{row.sourceId}</span>
          {row.sourceName && !/^[a-z]+:\/\//i.test(row.sourceName) && row.sourceName !== row.host ? ` · ${row.sourceName}` : ''}
        </div>
      </td>
      <td className="px-2.5 py-2 text-[12.5px] text-slate-400 truncate max-w-[200px]" title={row.groupTitle}>{row.groupTitle || '—'}</td>
      <td className="px-2.5 py-2 font-mono text-[11.5px] text-slate-300">{tested && row.resolution && row.resolution !== 'unknown' ? row.resolution : '—'}</td>
      <td className="px-2.5 py-2"><Feed row={row} testing={testing} /></td>
      <td className="px-2.5 py-2 text-[12px] text-slate-400 whitespace-nowrap">{ago(row.testedAt)}</td>
      <td className="px-2.5 py-2 text-[12px] text-slate-400">{row.tvgId ? 'Yes' : '—'}</td>
      <td className="pl-2.5 pr-3 py-2">
        <div className="flex items-center justify-end gap-1.5">
          <Btn onClick={() => onPreview(row)} title="Preview, muted" aria-label={`Preview ${n.name}`}>
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
          </Btn>
          {!tested && <Btn onClick={() => onTest(row)} disabled={busy}>Test</Btn>}
          <Btn tone={tested ? 'play' : 'plain'} onClick={() => onPlay(row)}>
            <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 24 24" aria-hidden><path d="M8 5v14l11-7z" /></svg>Play
          </Btn>
        </div>
      </td>
    </tr>
  );
});

export default function CatalogTable({ c, onPreview, onPlay }) {
  const scrollRef = useRef(null);
  const sentinel = useRef(null);
  const { rows, hasMore, loading, loadMore, selected, sort, setSort, run } = c;
  const testingKey = run?.current ? copyKey(run.current) : null;
  const busy = Boolean(run && !run.finished && !run.stopped && !run.error);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasMore) return undefined;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) loadMore(); }, { root: scrollRef.current, rootMargin: '400px' });
    io.observe(node);
    return () => io.disconnect();
  }, [hasMore, loadMore, rows.length]);

  const testOne = React.useCallback((row) => c.testCopies([row]), [c.testCopies]); // eslint-disable-line react-hooks/exhaustive-deps
  const phone = useMediaQuery(PHONE_QUERY);

  return (
    <div ref={scrollRef} className={`h-full overflow-auto transition-opacity duration-200 ${c.stale ? 'opacity-50' : ''}`} aria-busy={c.stale}>
      {phone && (
        <ul aria-label="Channels">
          {rows.map((row) => (
            <CatalogPhoneRow key={copyKey(row)} row={row} checked={selected.has(copyKey(row))} testing={testingKey === copyKey(row)} busy={busy}
              onToggle={c.toggleSelect} onTest={testOne} onPlay={onPlay} Logo={Logo} Feed={Feed} />
          ))}
          {loading && Array.from({ length: rows.length ? 3 : 10 }).map((_, i) => (
            <li key={`sk${i}`} className="flex items-center gap-3 border-b border-slate-800/70 px-4 py-3" aria-hidden>
              <span className="h-8 w-8 rounded-md bg-slate-800/70" /><span className="h-3 w-44 rounded bg-slate-800/70" />
            </li>
          ))}
        </ul>
      )}
      {/* Fixed columns need room: below this width the table scrolls sideways instead of crushing the Channel column. */}
      {!phone && <table className="w-full min-w-[1300px] border-collapse table-fixed">
        <colgroup><col style={{ width: 40 }} /><col /><col style={{ width: 180 }} /><col style={{ width: 160 }} /><col style={{ width: 72 }} /><col style={{ width: 140 }} /><col style={{ width: 90 }} /><col style={{ width: 56 }} /><col style={{ width: 190 }} /></colgroup>
        <thead className="sticky top-0 z-10 bg-slate-950 shadow-[0_1px_0_0_rgb(30_41_59)]">
          <tr>
            <th className="pl-3 pr-1 py-2.5"><input type="checkbox" aria-label="Select all shown" checked={rows.length > 0 && selected.size === rows.length} onChange={c.selectAll} className="accent-cyan-400" /></th>
            <SortHead label="Channel" k="name" sort={sort.key ? sort : { key: c.search.trim() ? null : 'name', dir: 'asc' }} onSort={setSort} />
            <SortHead label="Account" k="account" sort={sort} onSort={setSort} />
            <SortHead label="Category" k="category" sort={sort} onSort={setSort} />
            <Head>Quality</Head>
            <Head>Feed</Head>
            <SortHead label="Last test" k="tested" sort={sort} onSort={setSort} />
            <Head>Guide</Head>
            <Head className="text-right"><span className="sr-only">Actions</span></Head>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row key={copyKey(row)} row={row} checked={selected.has(copyKey(row))} testing={testingKey === copyKey(row)} busy={busy}
              onToggle={c.toggleSelect} onPreview={onPreview} onTest={testOne} onPlay={onPlay} />
          ))}
          {loading && Array.from({ length: rows.length ? 3 : 12 }).map((_, i) => (
            <tr key={`sk${i}`} className="border-b border-slate-800/70" aria-hidden>
              <td className="pl-3 py-3"><span className="block w-3.5 h-3.5 rounded bg-slate-800/70" /></td>
              <td className="px-2.5 py-3"><div className="flex items-center gap-2.5"><span className="w-8 h-8 rounded-md bg-slate-800/70" /><span className="h-3 w-48 rounded bg-slate-800/70" /></div></td>
              {[120, 100, 40, 60, 50, 24, 120].map((w, j) => <td key={j} className="px-2.5 py-3"><span className="block h-3 rounded bg-slate-800/60" style={{ width: w }} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>}
      {!loading && rows.length === 0 && !c.error && (
        <div className="px-6 py-16 text-center">
          <p className="text-[14px] text-slate-300">No channels match.</p>
          <p className="mt-1 text-[12.5px] text-slate-400">Try a shorter search, or remove a filter.</p>
          <button type="button" onClick={c.clearAll} className="mt-4 h-8 px-3 rounded-md border border-slate-700 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-slate-300 hover:text-slate-100">Clear search and filters</button>
        </div>
      )}
      {hasMore && <div ref={sentinel} className="h-10" aria-hidden />}
    </div>
  );
}
