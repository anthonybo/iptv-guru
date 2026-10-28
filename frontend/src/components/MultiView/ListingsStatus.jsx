import React, { useEffect, useState } from 'react';
import { getToken } from './slateData';
import ListingsPanel from './ListingsPanel';

/**
 * Today's game listings, at the foot of the tool rail: how many providers
 * and accounts the background refresher has fresh per-game channel names
 * for (backend/services/eventListingsRefresher.js), whether it is running,
 * and when it last ran. Play finds today's games only on fresh accounts, so
 * this says how well covered the shelf's Play is right now.
 */
const POLL_MS = 30000;

function ago(iso, now) {
  if (!iso) return null;
  const mins = Math.round((now - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m ago`;
}

// The refresher runs on the hour and half hour (server.js cron).
function nextRun(now) {
  const d = new Date(now);
  const m = d.getMinutes();
  d.setMinutes(m < 30 ? 30 : 60, 0, 0);
  return Math.max(1, Math.round((d.getTime() - now) / 60000));
}

export default function ListingsStatus() {
  const [status, setStatus] = useState(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      const token = getToken();
      if (!token) return;
      try {
        const resp = await fetch('/api/live-events/event-listings/status', { headers: { Authorization: `Bearer ${token}` } });
        const data = await resp.json();
        if (!alive) return;
        if (resp.ok && data.success) { setStatus(data); setFailed(false); } else setFailed(true);
      } catch {
        if (alive) setFailed(true);
      }
      if (alive) setNow(Date.now());
    };
    load();
    const t = setInterval(load, POLL_MS);
    return () => { alive = false; clearInterval(t); };
  }, []);

  if (!status) {
    return failed ? (
      <div className="px-3 py-2 text-[11px] text-zinc-500">Listings status unavailable</div>
    ) : null;
  }

  const target = status.targetProviders || 4;
  const fresh = Math.min(status.freshProviders || 0, target);
  const covered = fresh >= target;
  const last = ago(status.lastRefreshAt || status.lastCycle?.at, now);
  const tone = status.running ? '#e4e4e7' : covered ? '#4ade80' : fresh > 0 ? '#fbbf24' : '#f87171';

  return (
    <>
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="w-full text-left px-3 py-2.5 border-t border-zinc-800/60 hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/50 transition-colors"
      aria-label={`Game listings: ${status.freshProviders || 0} of ${status.targetProviders || 4} providers fresh. Open details`}
      title={`Per-game channel names (ESPN+, PPV, college…) are renamed daily. ${fresh} of ${target} providers have today's names; ${status.freshAccounts || 0} accounts are ready to play them. Refreshed every 30 minutes until ${target} providers are fresh.`}
    >
      <div className="flex items-center gap-1.5 mb-1.5">
        {status.running ? (
          <svg className="animate-spin flex-shrink-0" width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ color: tone }}>
            <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" opacity="0.25" />
            <path fill="currentColor" opacity="0.9" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        ) : (
          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: tone }} aria-hidden="true" />
        )}
        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-zinc-500">Game listings</span>
      </div>
      <div className="flex gap-0.5 mb-1.5" aria-hidden="true">
        {Array.from({ length: target }, (_, i) => (
          <span key={i} className="h-1 flex-1 rounded-full" style={{ background: i < fresh ? tone : 'rgba(255,255,255,0.1)' }} />
        ))}
      </div>
      <div className="text-[12px] font-medium text-zinc-200 tabular-nums">
        {fresh}/{target} providers fresh
      </div>
      <div className="text-[11px] text-zinc-500 tabular-nums">
        {status.freshAccounts || 0}/{status.accounts || 0} accounts ready
      </div>
      <div className="text-[11px] text-zinc-500 tabular-nums">
        {status.current ? `Refreshing ${status.current.host}` : status.paused ? 'Paused' : last ? `Updated ${last}` : 'Not refreshed yet'}
      </div>
      <div className="text-[11px] text-zinc-500 tabular-nums">
        {status.running ? '' : `Next check in ${nextRun(now)}m`}
      </div>
    </button>
    {open && <ListingsPanel onClose={() => setOpen(false)} />}
    </>
  );
}
