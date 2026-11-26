import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getToken } from './MultiView/slateData';

/**
 * The background guide (EPG) sync, in the sidebar's bottom cap: a spinner and
 * the current step while backend/workers/epgSync.js runs, otherwise when the
 * guide last changed. Click for the recent runs and "Update now".
 *
 * The worker runs outside the web server (launchd every 30 minutes, or
 * "Update now"), records each run in epg_sync_runs with a heartbeat, and also
 * posts macOS notifications when it starts and finishes real work.
 */
const POLL_IDLE_MS = 30000;
const POLL_RUNNING_MS = 4000;

export function ago(iso, now) {
  if (!iso) return null;
  const mins = Math.round((now - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `${h}h ${mins % 60}m ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export const clock = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export const TONE = { ok: '#34d399', nochange: '#64748b', partial: '#fbbf24', failed: '#f87171', running: '#67e8f9' };

export function Spinner({ size = 12, color = TONE.running }) {
  return (
    <svg className="animate-spin flex-shrink-0" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ color }}>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" opacity="0.25" />
      <path fill="currentColor" opacity="0.9" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
}

export default function EpgSyncStatus({ variant = 'row' }) {
  const [status, setStatus] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState(null);
  const anchor = useRef(null);

  const load = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    try {
      const resp = await fetch('/api/epg-sync/status', { headers: { Authorization: `Bearer ${token}` } });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      setStatus(await resp.json());
      setError(null);
    } catch (err) {
      setError(err.message);
    }
    setNow(Date.now());
  }, []);

  const running = status?.running || null;
  // Depend on a boolean, not `running`: each response is a new object, and the
  // effect fetches at once, so depending on the object refetched in a loop.
  const isRunning = !!running;
  useEffect(() => {
    let alive = true;
    const tick = () => { if (alive && !document.hidden) load(); };
    tick();
    const t = setInterval(tick, isRunning || starting ? POLL_RUNNING_MS : POLL_IDLE_MS);
    return () => { alive = false; clearInterval(t); };
  }, [load, isRunning, starting]);

  const updateNow = async () => {
    setStarting(true);
    try {
      const resp = await fetch('/api/epg-sync/run', { method: 'POST', headers: { Authorization: `Bearer ${getToken()}` } });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      setTimeout(load, 1500);
    } catch (err) {
      setError(err.message);
    } finally {
      setTimeout(() => setStarting(false), 6000);
    }
  };

  const last = status?.runs?.find(r => r.status !== 'running');
  const pct = running ? Math.round((running.progress || 0) * 100) : 0;
  const failedLast = last && (last.status === 'failed' || last.status === 'partial');
  const line = running
    ? `${running.step || 'Starting'} · ${pct}%`
    : error && !status ? 'Status unavailable'
    : failedLast ? `${last.status === 'failed' ? 'Update failed' : 'Partly updated'} ${ago(last.finished_at, now)}`
    : status?.lastLoadedAt ? `Updated ${ago(status.lastLoadedAt, now)}`
    : 'Not synced yet';
  const tone = running ? TONE.running : failedLast ? TONE[last.status] : status?.lastLoadedAt ? TONE.ok : TONE.nochange;
  const title = running ? `Guide updating: ${running.step || 'starting'} (${pct}%)` : `TV guide: ${line}. Click for details.`;

  const button = variant === 'compact' ? (
    <button
      ref={anchor}
      type="button"
      onClick={() => setOpen(v => !v)}
      className="relative h-9 w-9 self-center flex items-center justify-center rounded-md text-slate-400 hover:text-cyan-200 hover:bg-cyan-500/10 transition focus:outline-none focus:ring-1 focus:ring-cyan-500/40"
      title={title}
      aria-label={title}
    >
      {running ? <Spinner size={16} /> : (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 4v16" />
        </svg>
      )}
      {!running && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full" style={{ background: tone }} aria-hidden="true" />}
    </button>
  ) : (
    <button
      ref={anchor}
      type="button"
      onClick={() => setOpen(v => !v)}
      className="w-full text-left rounded-md px-2 py-1.5 hover:bg-cyan-500/10 transition focus:outline-none focus:ring-1 focus:ring-cyan-500/40"
      title={title}
      aria-label={title}
    >
      <div className="flex items-center gap-1.5">
        {running ? <Spinner size={10} /> : <span className="h-1.5 w-1.5 rounded-full flex-shrink-0" style={{ background: tone }} aria-hidden="true" />}
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">Guide</span>
      </div>
      <div className="mt-0.5 truncate text-[11px] text-slate-300 tabular-nums">{line}</div>
      {running && (
        <div className="mt-1 h-0.5 w-full rounded-full bg-slate-800" aria-hidden="true">
          <div className="h-0.5 rounded-full bg-cyan-300 transition-[width] duration-700" style={{ width: `${Math.max(3, pct)}%` }} />
        </div>
      )}
    </button>
  );

  return (
    <>
      {button}
      {open && <SyncPanel status={status} now={now} anchor={anchor} onClose={() => setOpen(false)}
        onUpdateNow={updateNow} starting={starting || !!running} error={error} />}
    </>
  );
}

function SyncPanel({ status, now, anchor, onClose, onUpdateNow, starting, error }) {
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
  const style = r
    ? { left: r.right + 8, bottom: Math.max(8, window.innerHeight - r.bottom) }
    : { left: 72, bottom: 8 };
  const running = status?.running;
  const runs = (status?.runs || []).filter(x => x.status !== 'running').slice(0, 8);

  return createPortal(
    <div ref={ref} role="dialog" aria-label="TV guide sync"
      className="fixed z-[60] w-[340px] rounded-lg bg-slate-900 ring-1 ring-slate-700/80 shadow-2xl text-slate-200"
      style={style}>
      <div className="flex items-center justify-between px-3 pt-3 pb-2">
        <div>
          <div className="text-[13px] font-semibold">TV guide sync</div>
          <div className="text-[11px] text-slate-500">Checks every 30 min in the background · skips on battery</div>
        </div>
        <button type="button" onClick={onUpdateNow} disabled={starting}
          className="rounded-md px-2.5 py-1 text-[11px] font-semibold bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-500/30 hover:bg-cyan-500/25 disabled:opacity-50 disabled:cursor-default focus:outline-none focus:ring-cyan-400/60">
          {running ? 'Updating…' : starting ? 'Starting…' : 'Update now'}
        </button>
      </div>

      {running && (
        <div className="mx-3 mb-2 rounded-md bg-slate-800/60 px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[12px]"><Spinner size={11} /> {running.step || 'Starting'}</div>
          <div className="mt-1.5 h-1 rounded-full bg-slate-700">
            <div className="h-1 rounded-full bg-cyan-300 transition-[width] duration-700" style={{ width: `${Math.max(3, Math.round((running.progress || 0) * 100))}%` }} />
          </div>
          <div className="mt-1 text-[10.5px] text-slate-500 tabular-nums">
            Started {ago(running.started_at, now)} · {running.trigger === 'schedule' ? 'scheduled' : 'started by hand'}
          </div>
        </div>
      )}

      {error && <div className="mx-3 mb-2 text-[11px] text-rose-300">Couldn't reach the server: {error}</div>}

      <div className="border-t border-slate-800 px-3 py-2">
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">Recent runs</div>
        {runs.length === 0 && <div className="py-1 text-[11px] text-slate-500">No runs yet.</div>}
        <ul className="max-h-64 overflow-y-auto">
          {runs.map(run => (
            <li key={run.id} className="py-1.5 border-b border-slate-800/60 last:border-0">
              <div className="flex items-center gap-1.5 text-[11.5px]">
                <span className="h-1.5 w-1.5 rounded-full flex-shrink-0" style={{ background: TONE[run.status] || TONE.nochange }} aria-hidden="true" />
                <span className="text-slate-300 tabular-nums">{clock(run.started_at)}</span>
                <span className="text-slate-500">· {run.trigger === 'schedule' ? 'scheduled' : 'by hand'}</span>
                {run.finished_at && (
                  <span className="ml-auto text-slate-500 tabular-nums">
                    {Math.max(1, Math.round((new Date(run.finished_at) - new Date(run.started_at)) / 1000))}s
                  </span>
                )}
              </div>
              <div className="pl-3 text-[11px] text-slate-400">{run.summary || run.status}</div>
              {(run.sources || []).filter(s => s.status === 'failed').map(s => (
                <div key={s.name} className="pl-3 text-[10.5px] text-rose-300/90 truncate" title={s.error}>{s.name}: {s.error}</div>
              ))}
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body
  );
}
