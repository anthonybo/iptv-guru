import React from 'react';
import { getAccountHealth, healthDotClasses, locationLabel } from '../utils';

/**
 * One server as one line (2026-11-25, "Servers" view): the default view of My
 * IPTV Sources. Most of the 66 servers carry one to three accounts, and each
 * used to get a 280-px card; this keeps a server to 48 px until it's opened.
 *
 * Shares the column template with ServerListHeader. Actions are the card's
 * own (DomainSection passes its handlers), so they behave exactly the same.
 */
// Written out in full so Tailwind sees it; header and lines share it.
export const SERVER_LINE_GRID = 'md:grid-cols-[20px_minmax(200px,1.3fr)_minmax(160px,1.6fr)_56px_92px_86px_150px_112px]';

const HEALTH_ORDER = ['error', 'warn', 'loading', 'unknown', 'ok'];
const TAGS = { xtream: ['XTR', 'text-blue-300 border-blue-500/40 bg-blue-500/10'], stalker: ['STK', 'text-purple-300 border-purple-500/40 bg-purple-500/10'] };

const daysLeft = (exp) => (exp && /^\d+$/.test(String(exp)) ? Math.round((Number(exp) * 1000 - Date.now()) / 864e5) : null);
const sayDays = (d) => (d >= 365 ? `${(d / 365).toFixed(1)} yr` : d >= 60 ? `${Math.round(d / 30)} mo` : `${d} d`);

const Icon = ({ d, className = 'h-4 w-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true"><path d={d} /></svg>
);
const IconButton = ({ label, onClick, disabled, children, tone = '' }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    disabled={disabled}
    onClick={(e) => { e.stopPropagation(); onClick?.(); }}
    className={`grid h-7 w-7 place-items-center rounded-md text-slate-500 transition-colors hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 disabled:cursor-not-allowed disabled:opacity-40 ${tone}`}
  >{children}</button>
);

export function ServerListHeader() {
  return (
    <div className={`hidden items-center gap-3.5 border-b border-slate-800 bg-slate-950/60 px-4 py-2.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.18em] text-slate-500 md:grid ${SERVER_LINE_GRID}`}>
      <span /><span>Server</span><span>Accounts by health</span><span className="text-right">Accts</span><span className="text-right">Channels</span><span className="text-right">Soonest exp.</span><span>State</span><span />
    </div>
  );
}

export default function ServerLine({
  group, sources, refreshStatus, testResults, collapsed, onToggle,
  onTestAll, testingAll, testProgress, onRefreshAll, isRefreshingThis, isRefreshingAny, refreshProgress, onCancelRefresh,
  onDeleteAll, failedCount, onDeleteFailed,
}) {
  const healthOf = (s) => getAccountHealth(s, refreshStatus[s.id], testResults[s.id]);
  const dots = [...sources].sort((a, b) => HEALTH_ORDER.indexOf(healthOf(a)) - HEALTH_ORDER.indexOf(healthOf(b)));
  const counts = sources.reduce((c, s) => { const h = healthOf(s); c[h] = (c[h] || 0) + 1; return c; }, {});
  const channels = sources.reduce((n, s) => n + (s.channel_count || 0), 0);
  const soonest = Math.min(...sources.map((s) => daysLeft(s.exp_date)).filter((d) => d != null && d >= 0));
  const expired = sources.filter((s) => { const d = daysLeft(s.exp_date); return d != null && d < 0; }).length;
  const bad = (counts.error || 0) + expired;
  const place = sources.map(locationLabel).find(Boolean);
  const [tag, tagCls] = TAGS[group.type] || [String(group.type || '').toUpperCase(), 'text-slate-300 border-slate-600/60'];

  let state;
  if (isRefreshingThis && refreshProgress?.total) state = <span className="text-blue-300">Refreshing {refreshProgress.current}/{refreshProgress.total}</span>;
  else if (testingAll) state = <span className="text-blue-300">Testing {testProgress.done}/{testProgress.total}</span>;
  else if (!bad && !counts.warn && !counts.unknown) state = <span className="text-emerald-300">{sources.length === 1 ? 'Works' : `All ${sources.length} work`}</span>;
  else if (bad >= sources.length) state = <span className="text-red-300">{sources.length === 1 ? 'Not working' : 'None work'}</span>;
  else if (bad) state = <span className="text-amber-300">{bad} need{bad === 1 ? 's' : ''} you</span>;
  else state = <span className="text-slate-400">{(counts.warn || 0) + (counts.unknown || 0)} to check</span>;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-expanded={!collapsed}
      onClick={onToggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
      className={`group/line grid cursor-pointer grid-cols-[20px_1fr_auto] items-center gap-3.5 px-4 py-2 transition-colors hover:bg-slate-900/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-400/50 ${SERVER_LINE_GRID} ${collapsed ? '' : 'bg-slate-900/60'}`}
    >
      <span className={`text-slate-500 transition-transform duration-150 ${collapsed ? '' : 'rotate-90 text-cyan-300'}`}><Icon d="m9 6 6 6-6 6" className="h-3.5 w-3.5" /></span>
      <span className="flex min-w-0 items-center gap-2.5">
        <span className={`shrink-0 rounded border px-1.5 py-px font-mono text-[9px] font-bold tracking-[0.1em] ${tagCls}`}>{tag}</span>
        <span className="min-w-0 leading-tight">
          <b className="block truncate font-semibold text-slate-100">{group.domain}</b>
          {place && <span className="block truncate text-[11.5px] text-slate-500">{place}</span>}
        </span>
      </span>
      <span className="flex max-w-full flex-wrap items-center gap-[2px] max-md:col-span-2 max-md:col-start-2 max-md:row-start-2" aria-label={Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')}>
        {dots.slice(0, 80).map((s) => <i key={s.id} className={`h-1.5 w-1.5 rounded-[1.5px] ${healthDotClasses[healthOf(s)].split(' ')[0]}`} />)}
        {dots.length > 80 && <span className="ml-1 font-mono text-[10px] text-slate-500">+{dots.length - 80}</span>}
      </span>
      <span className="text-right font-mono text-[12.5px] tabular-nums text-slate-300 max-md:hidden">{sources.length}</span>
      <span className="text-right font-mono text-[12.5px] tabular-nums text-slate-300 max-md:hidden">{channels.toLocaleString()}</span>
      <span className="text-right font-mono text-[12.5px] tabular-nums max-md:hidden">
        {Number.isFinite(soonest) ? <span className={soonest < 30 ? 'text-amber-300' : 'text-slate-300'}>{sayDays(soonest)}</span> : <span className="text-slate-600">—</span>}
      </span>
      <span className="text-[12px] font-semibold max-md:col-start-3 max-md:row-start-1">{state}</span>
      <span className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover/line:opacity-100 group-focus-within/line:opacity-100 max-md:hidden" style={(testingAll || isRefreshingThis || !collapsed) ? { opacity: 1 } : undefined}>
        {isRefreshingThis && onCancelRefresh
          ? <IconButton label="Stop this refresh" onClick={onCancelRefresh} tone="text-red-300"><Icon d="M6 6l12 12M18 6 6 18" /></IconButton>
          : <IconButton label={`Refresh all ${sources.length} on ${group.domain}`} onClick={onRefreshAll} disabled={isRefreshingAny}><Icon d="M20 11a8 8 0 0 0-14-5l-2 2M4 13a8 8 0 0 0 14 5l2-2M4 4v4h4M20 20v-4h-4" /></IconButton>}
        <IconButton label={`Test streams for all ${sources.length}`} onClick={onTestAll} disabled={testingAll}><Icon d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12l3 3 5-6" /></IconButton>
        {failedCount > 0 && <IconButton label={`Remove ${failedCount} failing`} onClick={onDeleteFailed} tone="text-red-300/80 hover:text-red-200"><Icon d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></IconButton>}
        <IconButton label={`Remove all ${sources.length} on ${group.domain}`} onClick={onDeleteAll} tone="hover:text-red-200"><Icon d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></IconButton>
      </span>
    </div>
  );
}
