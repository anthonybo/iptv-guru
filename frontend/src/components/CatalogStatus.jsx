import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getToken } from './MultiView/slateData';
import { ago, Spinner, TONE } from './EpgSyncStatus';
import { formatSecs } from './refreshRunFormat';

/**
 * The Movies / TV Series catalog rebuilds in the sidebar's bottom cap, next to the
 * refresh and EPG indicators. These rebuilds are the heavy background work (a full
 * one is 10-12 minutes of disk), and they used to run with nothing on screen: now
 * a spinner, which catalog, full or incremental, time so far against the last
 * rebuild of the same kind, and Cancel (it rolls back; the catalog stays as it was).
 * Shows how the last one ended for a while after; hidden otherwise.
 *
 * Reads /api/vod/catalog/status (backend/services/vodCatalogService.js getStatus).
 */
const POLL_IDLE_MS = 30000;
const POLL_RUNNING_MS = 3000;
const SHOW_AFTER_MS = 30 * 60e3;
const NAME = { movie: 'Movies', series: 'TV Series' };

const authed = (init = {}) => ({ ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${getToken()}` } });

/** Elapsed seconds, and a progress fraction from the expected time (never shows done before it is). */
function timing(c, now) {
  const elapsed = Math.max(0, (now - new Date(c.last_attempt_at).getTime()) / 1000);
  const expected = c.expected_ms ? c.expected_ms / 1000 : null;
  const frac = expected ? Math.min(0.95, elapsed / expected) : null;
  return { elapsed, expected, frac };
}

export default function CatalogStatus({ variant = 'row' }) {
  const [catalogs, setCatalogs] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  const anchor = useRef(null);

  const load = useCallback(async () => {
    if (!getToken()) return;
    try {
      const resp = await fetch('/api/vod/catalog/status', authed());
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      setCatalogs((await resp.json()).catalogs || []);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
    setNow(Date.now());
  }, []);

  const building = catalogs.filter(c => c.building);
  useEffect(() => {
    let alive = true;
    const tick = () => { if (alive && !document.hidden) load(); };
    tick();
    const t = setInterval(tick, building.length ? POLL_RUNNING_MS : POLL_IDLE_MS);
    return () => { alive = false; clearInterval(t); };
  }, [load, building.length]);
  // The elapsed time moves every second while something builds.
  useEffect(() => {
    if (!building.length) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [building.length]);

  const cancel = async (kind) => {
    try {
      await fetch(`/api/vod/catalog/${kind}/cancel`, authed({ method: 'POST' }));
      setTimeout(load, 800);
    } catch (err) {
      setError(err.message);
    }
  };

  const last = [...catalogs].filter(c => !c.building && c.refreshed_at)
    .sort((a, b) => new Date(b.last_attempt_at || b.refreshed_at) - new Date(a.last_attempt_at || a.refreshed_at))[0];
  const lastAt = last ? new Date(last.last_attempt_at || last.refreshed_at).getTime() : 0;
  const recent = last && now - lastAt < SHOW_AFTER_MS;
  if (!building.length && !recent && !open) return null;

  const cur = building[0];
  const t = cur ? timing(cur, now) : null;
  const line = cur
    ? `${NAME[cur.kind]} · ${cur.building_mode || 'starting'} · ${formatSecs(t.elapsed)}${t.expected ? ` of ~${formatSecs(t.expected)}` : ''}`
    : `${NAME[last.kind]} ${last.status === 'error' ? 'failed' : 'rebuilt'} ${ago(last.last_attempt_at || last.refreshed_at, now)}`;
  const tone = cur ? TONE.running : last?.status === 'error' ? TONE.failed : TONE.ok;
  const title = cur ? `Rebuilding the ${NAME[cur.kind]} catalog (${cur.building_mode || 'starting'})` : `Catalog: ${line}. Click for details.`;

  const button = variant === 'compact' ? (
    <button ref={anchor} type="button" onClick={() => setOpen(v => !v)} title={title} aria-label={title}
      className="relative h-9 w-9 self-center flex items-center justify-center rounded-md text-slate-400 hover:text-cyan-200 hover:bg-cyan-500/10 transition focus:outline-none focus:ring-1 focus:ring-cyan-500/40">
      {cur ? <Spinner size={16} /> : (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="4" y="3" width="16" height="18" rx="1.5" /><path d="M8 3v18M16 3v18M4 9h4M4 15h4M16 9h4M16 15h4" />
        </svg>
      )}
      {!cur && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full" style={{ background: tone }} aria-hidden="true" />}
    </button>
  ) : (
    <button ref={anchor} type="button" onClick={() => setOpen(v => !v)} title={title} aria-label={title}
      className="w-full text-left rounded-md px-2 py-1.5 hover:bg-cyan-500/10 transition focus:outline-none focus:ring-1 focus:ring-cyan-500/40">
      <div className="flex items-center gap-1.5">
        {cur ? <Spinner size={10} /> : <span className="h-1.5 w-1.5 rounded-full flex-shrink-0" style={{ background: tone }} aria-hidden="true" />}
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">Catalog</span>
      </div>
      <div className="mt-0.5 truncate text-[11px] text-slate-300 tabular-nums">{line}</div>
      {cur && (
        <div className="mt-1 h-0.5 w-full rounded-full bg-slate-800" aria-hidden="true">
          <div className="h-0.5 rounded-full bg-cyan-300 transition-[width] duration-700" style={{ width: `${Math.max(3, Math.round((t.frac ?? 0.05) * 100))}%` }} />
        </div>
      )}
    </button>
  );

  return (
    <>
      {button}
      {open && <CatalogPanel catalogs={catalogs} now={now} anchor={anchor} error={error} onClose={() => setOpen(false)} onCancel={cancel} />}
    </>
  );
}

function CatalogPanel({ catalogs, now, anchor, error, onClose, onCancel }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target) && !anchor.current?.contains(e.target)) onClose();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [onClose, anchor]);

  const r = anchor.current?.getBoundingClientRect();
  const style = r ? { left: r.right + 8, bottom: Math.max(8, window.innerHeight - r.bottom) } : { left: 72, bottom: 8 };

  return createPortal(
    <div ref={ref} role="dialog" aria-label="Movies and TV catalogs"
      className="fixed z-[60] w-[340px] rounded-lg bg-slate-900 ring-1 ring-slate-700/80 shadow-2xl text-slate-200" style={style}>
      <div className="px-3 pt-3 pb-2">
        <div className="text-[13px] font-semibold">Movies &amp; TV catalogs</div>
        <div className="text-[11px] text-slate-500">Rebuilt on the server after a refresh changes titles · only the changed accounts' titles when it can</div>
      </div>
      {error && <div className="mx-3 mb-2 text-[11px] text-rose-300">Couldn't reach the server: {error}</div>}
      {catalogs.length === 0 && <div className="mx-3 mb-3 text-[11px] text-slate-500">No catalog built yet.</div>}
      {catalogs.map((c) => {
        const t = c.building ? timing(c, now) : null;
        return (
          <div key={c.kind} className="mx-3 mb-2 rounded-md bg-slate-800/60 px-2.5 py-2">
            <div className="flex items-center gap-1.5 text-[12px]">
              {c.building ? <Spinner size={11} /> : <span className="h-1.5 w-1.5 rounded-full" style={{ background: c.status === 'error' ? TONE.failed : TONE.ok }} aria-hidden="true" />}
              <span className="font-semibold">{NAME[c.kind]}</span>
              <span className="text-slate-400">· {Number(c.row_count || 0).toLocaleString()} titles</span>
            </div>
            {c.building ? (
              <>
                <div className="mt-0.5 text-[11px] text-slate-300">Rebuilding ({c.building_mode || 'starting'})</div>
                <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
                  {formatSecs(t.elapsed)} so far{t.expected ? ` · the last ${c.building_mode} one took ${formatSecs(t.expected)}` : ''}
                </div>
                <div className="mt-1.5 h-1 rounded-full bg-slate-700">
                  <div className="h-1 rounded-full bg-cyan-300 transition-[width] duration-700" style={{ width: `${Math.max(3, Math.round((t.frac ?? 0.05) * 100))}%` }} />
                </div>
                <div className="mt-1.5 flex justify-end">
                  <button type="button" onClick={() => onCancel(c.kind)}
                    className="rounded px-2 py-0.5 text-[10.5px] font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/15">
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                {c.status === 'error'
                  ? `Last rebuild failed ${ago(c.last_attempt_at, now)}: ${c.last_error || 'unknown error'}`
                  : `Rebuilt ${ago(c.refreshed_at, now)}${c.last_mode ? ` · ${c.last_mode}` : ''}${c.last_duration_ms ? ` · took ${formatSecs(c.last_duration_ms / 1000)}` : ''}` +
                    (c.last_error === 'Cancelled' ? ` · last rebuild cancelled ${ago(c.last_attempt_at, now)}` : '')}
              </div>
            )}
          </div>
        );
      })}
    </div>,
    document.body
  );
}
