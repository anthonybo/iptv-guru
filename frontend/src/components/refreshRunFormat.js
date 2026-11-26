/**
 * Shared wording for a server-side source refresh run (status from
 * GET /api/source-refresh/status): elapsed time and time left. The server
 * sends its own clock (server_now) so a skewed laptop clock can't skew these.
 */
export const MODE_LABEL = { all: 'Everything', channels: 'Channels', movies: 'Movies', series: 'TV Series' };

/** 75 → "1m 15s", 4000 → "1h 6m" */
export function formatSecs(sec) {
  if (sec == null || !Number.isFinite(sec)) return null;
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** Remember the server/client clock gap when a status arrives. */
export function stampRun(run) {
  if (run && run.server_now) run._skewMs = new Date(run.server_now).getTime() - Date.now();
  if (run) run._fetchedAt = Date.now();
  return run;
}

/** { elapsed, stepElapsed, left } in seconds, ticking with the local clock. */
export function runTiming(run, nowMs = Date.now()) {
  if (!run) return {};
  const serverNow = nowMs + (run._skewMs || 0);
  const since = (iso) => (iso ? (serverNow - new Date(iso).getTime()) / 1000 : null);
  const drift = run._fetchedAt ? (nowMs - run._fetchedAt) / 1000 : 0;
  return {
    elapsed: since(run.started_at),
    stepElapsed: since(run.step_started_at),
    left: run.eta_seconds == null ? null : Math.max(0, run.eta_seconds - drift),
  };
}
