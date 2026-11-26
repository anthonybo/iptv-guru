import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getToken } from './MultiView/slateData';
import { ago, clock, Spinner, TONE } from './EpgSyncStatus';
import { formatSecs, runTiming, stampRun } from './refreshRunFormat';

/**
 * Source refreshes (channels, movies, TV series) in the sidebar's bottom cap,
 * on every page: a spinner, "38 / 196" and the current step while a run goes,
 * and how the last one ended for a while after. Click for the accounts in
 * progress, Cancel, and recent runs with why each one ended.
 *
 * The run lives on the server (backend/services/sourceRefreshJobs.js), so this
 * only reads /api/source-refresh/status. Hidden when nothing ran recently.
 */
const POLL_IDLE_MS = 30000;
const POLL_RUNNING_MS = 3000;
const SHOW_AFTER_MS = 30 * 60e3; // keep the last result visible this long

const MODE_LABEL = { all: 'Everything', channels: 'Channels', movies: 'Movies', series: 'TV Series' };
const RUN_TONE = { ...TONE, cancelled: TONE.nochange, interrupted: TONE.partial };

const authed = (init = {}) => ({ ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${getToken()}` } });

export default function SourceRefreshStatus({ variant = 'row', onOpenSources }) {
  const [status, setStatus] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(null);
  const anchor = useRef(null);

  const load = useCallback(async () => {
    if (!getToken()) return;
    try {
      const resp = await fetch('/api/source-refresh/status', authed());
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const body = await resp.json();
      stampRun(body.running);
      setStatus(body);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
    setNow(Date.now());
  }, []);

  const running = status?.running || null;
  // A boolean, not the object: each response is new, and the effect fetches at
  // once, so depending on `running` refetched in a loop.
  const isRunning = !!running;
  useEffect(() => {
    let alive = true;
    const tick = () => { if (alive && !document.hidden) load(); };
    tick();
    const t = setInterval(tick, isRunning ? POLL_RUNNING_MS : POLL_IDLE_MS);
    // A refresh started from My IPTV Sources: pick it up at once, not in 30 s.
    const kick = () => setTimeout(tick, 500);
    window.addEventListener('source-refresh-started', kick);
    return () => { alive = false; clearInterval(t); window.removeEventListener('source-refresh-started', kick); };
  }, [load, isRunning]);

  const cancel = async () => {
    if (!running) return;
    try {
      await fetch(`/api/source-refresh/${running.id}/cancel`, authed({ method: 'POST' }));
      setTimeout(load, 800);
    } catch (err) {
      setError(err.message);
    }
  };

  const last = status?.runs?.find(r => r.status !== 'running') || null;
  const recent = last?.finished_at && now - new Date(last.finished_at).getTime() < SHOW_AFTER_MS;
  if (!running && !recent && !open) return null;

  const pct = running && running.total ? Math.round((running.done / running.total) * 100) : 0;
  const label = MODE_LABEL[(running || last)?.mode] || 'Sources';
  const timing = runTiming(running, now);
  const line = running
    ? `${running.done} / ${running.total}${timing.left != null ? ` · ~${formatSecs(timing.left)} left` : ''}${running.step ? ` · ${running.step}` : ''}`
    : `${last.status === 'ok' ? 'Done' : last.status === 'cancelled' ? 'Cancelled' : last.status === 'interrupted' ? 'Interrupted' : last.status === 'partial' ? 'Partly done' : 'Failed'} ${ago(last.finished_at, now)}`;
  const tone = running ? TONE.running : RUN_TONE[last?.status] || TONE.nochange;
  const title = running
    ? `Refreshing ${label.toLowerCase()}: ${running.done} of ${running.total} accounts${running.step ? ` — ${running.step}` : ''}`
    : `${label} refresh: ${line}. Click for details.`;

  const button = variant === 'compact' ? (
    <button ref={anchor} type="button" onClick={() => setOpen(v => !v)} title={title} aria-label={title}
      className="relative h-9 w-9 self-center flex items-center justify-center rounded-md text-slate-400 hover:text-emerald-200 hover:bg-emerald-500/10 transition focus:outline-none focus:ring-1 focus:ring-emerald-500/40">
      {running ? <Spinner size={16} color="#6ee7b7" /> : (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7" />
        </svg>
      )}
      {!running && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full" style={{ background: tone }} aria-hidden="true" />}
    </button>
  ) : (
    <button ref={anchor} type="button" onClick={() => setOpen(v => !v)} title={title} aria-label={title}
      className="w-full text-left rounded-md px-2 py-1.5 hover:bg-emerald-500/10 transition focus:outline-none focus:ring-1 focus:ring-emerald-500/40">
      <div className="flex items-center gap-1.5">
        {running ? <Spinner size={10} color="#6ee7b7" /> : <span className="h-1.5 w-1.5 rounded-full flex-shrink-0" style={{ background: tone }} aria-hidden="true" />}
        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">Refresh · {label}</span>
      </div>
      <div className="mt-0.5 truncate text-[11px] text-slate-300 tabular-nums">{line}</div>
      {running && (
        <div className="mt-1 h-0.5 w-full rounded-full bg-slate-800" aria-hidden="true">
          <div className="h-0.5 rounded-full bg-emerald-300 transition-[width] duration-700" style={{ width: `${Math.max(3, pct)}%` }} />
        </div>
      )}
    </button>
  );

  return (
    <>
      {button}
      {open && <RefreshPanel status={status} now={now} anchor={anchor} error={error} onClose={() => setOpen(false)}
        onCancel={cancel} onOpenSources={onOpenSources ? () => { setOpen(false); onOpenSources(); } : null} />}
    </>
  );
}

function RefreshPanel({ status, now, anchor, error, onClose, onCancel, onOpenSources }) {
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
  const running = status?.running;
  const runs = (status?.runs || []).filter(x => x !== running && x.status !== 'running').slice(0, 6);
  const pct = running && running.total ? Math.round((running.done / running.total) * 100) : 0;

  return createPortal(
    <div ref={ref} role="dialog" aria-label="Source refresh"
      className="fixed z-[60] w-[340px] rounded-lg bg-slate-900 ring-1 ring-slate-700/80 shadow-2xl text-slate-200" style={style}>
      <div className="flex items-center justify-between px-3 pt-3 pb-2">
        <div>
          <div className="text-[13px] font-semibold">Source refresh</div>
          <div className="text-[11px] text-slate-500">Runs on the server · keeps going if you leave the page</div>
        </div>
        {onOpenSources && (
          <button type="button" onClick={onOpenSources}
            className="rounded-md px-2.5 py-1 text-[11px] font-semibold bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25 focus:outline-none focus:ring-emerald-400/60">
            My IPTVs
          </button>
        )}
      </div>

      {running && (
        <div className="mx-3 mb-2 rounded-md bg-slate-800/60 px-2.5 py-2">
          <div className="flex items-center gap-1.5 text-[12px]">
            <Spinner size={11} color="#6ee7b7" /> {MODE_LABEL[running.mode]} · {running.done} of {running.total} accounts
          </div>
          {running.step && <div className="mt-0.5 text-[11px] text-slate-400">{running.step}</div>}
          {(() => {
            const t = runTiming(running, now);
            return (
              <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
                {formatSecs(t.elapsed)} so far{t.left != null ? ` · about ${formatSecs(t.left)} left` : ' · estimating time left…'}
              </div>
            );
          })()}
          <div className="mt-1.5 h-1 rounded-full bg-slate-700">
            <div className="h-1 rounded-full bg-emerald-300 transition-[width] duration-700" style={{ width: `${Math.max(3, pct)}%` }} />
          </div>
          {(running.current || []).length > 0 && (
            <div className="mt-1.5 text-[10.5px] text-slate-400 truncate" title={running.current.map(c => c.name).join(', ')}>
              Now: {running.current.map(c => c.host || c.name).join(', ')}
            </div>
          )}
          <div className="mt-1 flex items-center justify-between text-[10.5px] text-slate-500 tabular-nums">
            <span>
              {running.ok} ok{running.failed ? ` · ${running.failed} failed` : ''}{running.rate_limited ? ` · ${running.rate_limited} throttled` : ''}{running.skipped ? ` · ${running.skipped} host gone` : ''} · started {ago(running.started_at, now)}
            </span>
            <button type="button" onClick={onCancel} disabled={running.cancel_requested}
              className="rounded px-2 py-0.5 text-[10.5px] font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/15 disabled:opacity-50">
              {running.cancel_requested ? 'Stopping…' : 'Cancel'}
            </button>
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
                <span className="h-1.5 w-1.5 rounded-full flex-shrink-0" style={{ background: RUN_TONE[run.status] || TONE.nochange }} aria-hidden="true" />
                <span className="text-slate-300 tabular-nums">{clock(run.started_at)}</span>
                <span className="text-slate-500">· {MODE_LABEL[run.mode]} · {run.scope}</span>
                {run.finished_at && (
                  <span className="ml-auto text-slate-500 tabular-nums">
                    {Math.max(1, Math.round((new Date(run.finished_at) - new Date(run.started_at)) / 1000))}s
                  </span>
                )}
              </div>
              <div className="pl-3 text-[11px] text-slate-400">{run.summary || run.status}</div>
            </li>
          ))}
        </ul>
      </div>
    </div>,
    document.body
  );
}
