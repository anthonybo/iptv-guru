import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getToken } from './slateData';
import { LW } from './LineupShelf';

/**
 * Game listings panel (the "connection map" direction): how many streams the
 * fresh accounts can run on today's games, every provider with one square
 * per account, and the refresher's controls. Backed by
 * backend/services/eventListingsRefresher.js. Per-game channels (ESPN+
 * slots, PPV, league passes) are renamed daily, so Play only finds today's
 * games on accounts whose listings were refreshed today.
 *
 * Expired accounts are hidden: they are never usable.
 */

// Readable on the panel ground at a desk and across the room: secondary text
// stays above 4.5:1 on #0e0f12.
const C = {
  ...LW,
  dim: '#c4c4cc',
  faint: '#9a9aa4',
  ok: '#4ade80',
  warn: '#fbbf24',
  bad: '#f87171',
  spare: 'rgba(255,255,255,0.16)'
};

const api = async (path, opts = {}) => {
  const resp = await fetch(`/api${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}`, ...(opts.headers || {}) }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.success === false) throw new Error(data.error || data.message || `HTTP ${resp.status}`);
  return data;
};

function ago(iso, now) {
  if (!iso) return 'never';
  const mins = Math.round((now - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const STATE = {
  fresh: { label: 'Fresh', tone: C.ok },
  stale: { label: 'Stale', tone: C.warn },
  not_yet: { label: 'Not refreshed yet', tone: C.faint },
  few_games: { label: 'Few games', tone: C.faint },
  no_games: { label: 'No game categories', tone: C.faint },
  error: { label: 'Last refresh failed', tone: C.bad },
  unavailable: { label: "Can't use", tone: C.bad }
};

// One square per account. Colour is the account's state; the title says it.
function accountTone(a) {
  if (a.excluded) return 'skipped';
  if (a.fresh) return 'fresh';
  if (a.inRotation) return 'stale';
  return 'spare';
}
function Square({ kind, title, size = 14 }) {
  const style = { width: size, height: size, borderRadius: 4, flex: 'none', display: 'inline-block' };
  if (kind === 'fresh') style.background = C.ok;
  else if (kind === 'stale') style.background = C.warn;
  else if (kind === 'spare') style.background = C.spare;
  else style.boxShadow = `inset 0 0 0 1.5px ${C.bad}`;
  return <span title={title} aria-hidden={title ? undefined : 'true'} style={style} />;
}

function Button({ children, onClick, disabled, primary = false, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[13.5px] font-semibold flex-shrink-0 disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 transition-colors"
      style={primary ? { background: C.text, color: C.ground } : { background: 'rgba(255,255,255,0.09)', color: C.text }}
      onMouseEnter={(e) => { if (!primary && !disabled) e.currentTarget.style.background = 'rgba(255,255,255,0.15)'; }}
      onMouseLeave={(e) => { if (!primary) e.currentTarget.style.background = 'rgba(255,255,255,0.09)'; }}
    >
      {children}
    </button>
  );
}

function Stepper({ id, label, hint, value, min, max, onChange, busy }) {
  return (
    <div className="flex items-center gap-4 py-3">
      <div className="flex-1 min-w-0">
        <label htmlFor={id} className="block text-[15px] font-semibold" style={{ color: C.text }}>{label}</label>
        <div className="text-[13px] leading-snug mt-0.5" style={{ color: C.faint }}>{hint}</div>
      </div>
      <div className="flex items-center rounded-lg flex-shrink-0" style={{ boxShadow: `inset 0 0 0 1px ${C.line}` }}>
        <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={busy || value <= min} onClick={() => onChange(value - 1)} className="w-10 h-10 text-[18px] rounded-l-lg hover:bg-white/[0.08] disabled:opacity-30 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70" style={{ color: C.text }}>−</button>
        <output id={id} className="w-10 text-center text-[16px] font-semibold tabular-nums" style={{ color: C.text }}>{value}</output>
        <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={busy || value >= max} onClick={() => onChange(value + 1)} className="w-10 h-10 text-[18px] rounded-r-lg hover:bg-white/[0.08] disabled:opacity-30 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70" style={{ color: C.text }}>+</button>
      </div>
    </div>
  );
}

/**
 * Category picker: type to filter the categories the providers really use,
 * or browse them. Sports/event categories are always included and shown as
 * such; picking any other adds it to every background refresh.
 */
function CategoryPicker({ selected, onChange, busy }) {
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [showIncluded, setShowIncluded] = useState(false);
  const boxRef = useRef(null);

  const load = useCallback(async () => {
    if (catalog) return;
    try { setCatalog(await api('/live-events/event-listings/categories')); } catch (err) { setError(err.message); }
  }, [catalog]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const chosen = useMemo(() => new Set(selected), [selected]);
  const matches = useMemo(() => {
    const list = catalog?.categories || [];
    const needle = q.trim().toLowerCase();
    return list
      .filter((c) => (showIncluded ? true : !c.included))
      .filter((c) => !needle || c.name.toLowerCase().includes(needle))
      .slice(0, 200);
  }, [catalog, q, showIncluded]);

  const toggle = (name) => onChange(chosen.has(name) ? selected.filter((x) => x !== name) : [...selected, name]);

  return (
    <div ref={boxRef} className="relative">
      <input
        id="listings-category-search"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => { setOpen(true); load(); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
          if (e.key === 'Enter' && matches[0]) { e.preventDefault(); toggle(matches[0].name); }
        }}
        placeholder="Search or browse categories (News, UK, Kids…)"
        role="combobox"
        aria-expanded={open}
        aria-controls="listings-category-list"
        aria-autocomplete="list"
        className="w-full h-11 px-3.5 rounded-lg text-[14.5px] bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        style={{ color: C.text, boxShadow: `inset 0 0 0 1px ${C.line}` }}
      />
      {open && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-10 rounded-lg overflow-hidden" style={{ background: C.surface, boxShadow: `inset 0 0 0 1px ${C.line}, 0 16px 40px -12px rgba(0,0,0,0.85)` }}>
          <div className="flex items-center gap-3 px-3.5 py-2 border-b text-[12.5px]" style={{ borderColor: C.line, color: C.faint }}>
            <span className="flex-1">
              {catalog ? `${catalog.categories.length.toLocaleString()} categories from ${catalog.providersAsked} providers` : error ? `Couldn't load categories: ${error}` : 'Loading categories from your providers…'}
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showIncluded} onChange={(e) => setShowIncluded(e.target.checked)} className="accent-white" />
              Show sports already included
            </label>
          </div>
          <ul id="listings-category-list" role="listbox" aria-multiselectable="true" className="max-h-72 overflow-y-auto py-1">
            {catalog && matches.length === 0 && (
              <li className="px-3.5 py-3 text-[13.5px]" style={{ color: C.faint }}>No category matches “{q}”.</li>
            )}
            {matches.map((c) => {
              const on = c.included || chosen.has(c.name);
              return (
                <li key={c.name} role="option" aria-selected={on}>
                  <button
                    type="button"
                    disabled={c.included || busy}
                    onClick={() => toggle(c.name)}
                    className="w-full flex items-center gap-3 px-3.5 py-2 text-left hover:bg-white/[0.06] disabled:cursor-default focus:outline-none focus-visible:bg-white/[0.08]"
                  >
                    <span className="w-4 h-4 rounded flex items-center justify-center flex-shrink-0" style={{ background: on ? C.text : 'transparent', boxShadow: on ? 'none' : `inset 0 0 0 1.5px ${C.faint}` }} aria-hidden="true">
                      {on && <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke={C.ground} strokeWidth="3.5"><path d="M5 12l5 5 9-10" /></svg>}
                    </span>
                    <span className="flex-1 min-w-0 text-[14px] truncate" style={{ color: C.text }}>{c.name}</span>
                    <span className="text-[12px] tabular-nums flex-shrink-0" style={{ color: C.faint }}>
                      {c.included ? 'Sports, always' : `${c.providers} provider${c.providers === 1 ? '' : 's'}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function ProviderRow({ p, now, perProvider, onRefresh, onFullRefresh, fullRefreshing }) {
  const [open, setOpen] = useState(false);
  const st = STATE[p.state] || STATE.stale;
  const reasons = p.state === 'unavailable' ? [...new Set(p.accounts.map((a) => a.excluded).filter(Boolean))] : [];
  const inRotation = p.accounts.filter((a) => a.inRotation).length;
  return (
    <li className="py-4 border-b" style={{ borderColor: C.line }}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex-1 min-w-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-md">
          <span className="flex items-center gap-2.5 flex-wrap">
            <span className="text-[16px] font-semibold" style={{ color: C.text }}>{p.host}</span>
            <span className="text-[13.5px] font-medium" style={{ color: p.refreshing ? C.text : st.tone }}>
              {p.refreshing ? 'Refreshing now…' : p.queuePosition ? `Queued, #${p.queuePosition}` : st.label}
            </span>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" style={{ color: C.faint, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 200ms' }}><path d="M6 9l6 6 6-6" /></svg>
          </span>
          <span className="block mt-1 text-[13.5px] tabular-nums" style={{ color: C.dim }}>
            {p.gameChannels != null ? `${p.gameChannels.toLocaleString()} game channels` : 'Games not known yet'}
            {` · ${p.connections} connection${p.connections === 1 ? '' : 's'} in use · ${inRotation} of ${p.accounts.length} account${p.accounts.length === 1 ? '' : 's'} · ${ago(p.lastRefreshAt, now)}`}
          </span>
        </button>
        {p.state !== 'unavailable' && (
          <Button onClick={() => onRefresh(p.host)} disabled={p.refreshing || Boolean(p.queuePosition)} title="Refresh this provider's game listings now">
            {p.refreshing ? 'Refreshing…' : p.queuePosition ? 'Queued' : 'Refresh'}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-1 mt-2.5" role="img" aria-label={`${p.accounts.filter((a) => a.fresh).length} fresh, ${p.accounts.filter((a) => a.inRotation && !a.fresh).length} stale, ${p.accounts.filter((a) => !a.inRotation && !a.excluded).length} spare, ${p.accounts.filter((a) => a.excluded).length} skipped accounts`}>
        {p.accounts.map((a) => <Square key={a.id} kind={accountTone(a)} title={`${a.name}: ${a.excluded ? `skipped (${a.excluded})` : a.fresh ? 'fresh, in use' : a.inRotation ? 'in use, stale' : 'spare'}`} />)}
      </div>
      {reasons.length > 0 && <p className="mt-2 text-[13px]" style={{ color: C.bad }}>Every account skipped: {reasons.join(', ')}</p>}
      {p.error && !['fresh', 'unavailable'].includes(p.state) && <p className="mt-2 text-[13px] break-words" style={{ color: C.bad }}>{p.error}</p>}

      {open && (
        <div className="mt-3 rounded-lg overflow-x-auto" style={{ background: C.surface }}>
          <table className="w-full text-[13.5px] tabular-nums" style={{ minWidth: 460 }}>
            <thead>
              <tr className="text-left text-[12px]" style={{ color: C.faint }}>
                <th className="font-semibold px-3 py-2.5">Account</th>
                <th className="font-semibold px-2 py-2.5">Game listings</th>
                <th className="font-semibold px-2 py-2.5">Conn</th>
                <th className="font-semibold px-2 py-2.5">Expires</th>
                <th className="px-3 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {p.accounts.map((a) => (
                <tr key={a.id} className="border-t" style={{ borderColor: C.line }}>
                  <td className="px-3 py-2.5">
                    <span className="flex items-center gap-2.5">
                      <Square kind={accountTone(a)} size={10} />
                      <span className="font-semibold truncate max-w-[160px]" style={{ color: C.text }} title={a.name}>{a.name}</span>
                      {a.inRotation && <span className="text-[11.5px] flex-shrink-0" style={{ color: C.faint }}>in use</span>}
                    </span>
                  </td>
                  <td className="px-2 py-2.5" style={{ color: C.dim }}>
                    {a.excluded ? <span style={{ color: C.bad }}>Skipped: {a.excluded}</span> : a.lastRefreshAt ? `${a.fresh ? `${(a.gameChannels || 0).toLocaleString()} · ` : ''}${ago(a.lastRefreshAt, now)}` : 'Never'}
                  </td>
                  <td className="px-2 py-2.5" style={{ color: C.dim }}>{a.maxConnections || 1}</td>
                  <td className="px-2 py-2.5" style={{ color: C.dim }}>{a.expires ? new Date(a.expires).toLocaleDateString() : '—'}</td>
                  <td className="px-3 py-1.5 text-right">
                    <Button onClick={() => onFullRefresh(a.id)} disabled={fullRefreshing.has(a.id) || a.excluded === 'inactive'} title="Refresh this account's whole channel list (every category, not VOD). Takes a few minutes.">
                      {fullRefreshing.has(a.id) ? 'Refreshing…' : 'Full refresh'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-3 py-2.5 text-[12.5px] border-t" style={{ borderColor: C.line, color: C.faint }}>
            The top {perProvider} usable accounts get this provider's game listings. Full refresh reloads one account's whole list.
          </p>
        </div>
      )}
    </li>
  );
}

export default function ListingsPanel({ onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [fullRefreshing, setFullRefreshing] = useState(() => new Set());
  const [filter, setFilter] = useState('usable');

  const load = useCallback(async () => {
    try { setData(await api('/live-events/event-listings/details')); setError(null); } catch (err) { setError(err.message); }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { clearInterval(t); window.removeEventListener('keydown', onKey); };
  }, [load, onClose]);

  const act = async (fn) => { setBusy(true); try { await fn(); await load(); } catch (err) { setError(err.message); } setBusy(false); };
  const saveSettings = (patch) => act(() => api('/live-events/event-listings/settings', { method: 'PUT', body: JSON.stringify(patch) }));
  const runNow = () => act(() => api('/live-events/event-listings/run', { method: 'POST' }));
  const refreshProvider = (host) => act(() => api('/live-events/event-listings/refresh-provider', { method: 'POST', body: JSON.stringify({ host }) }));
  const fullRefresh = async (id) => {
    setFullRefreshing((s) => new Set(s).add(id));
    try { await api(`/iptv/sources/${id}/refresh-account-info?skipVod=1`, { method: 'POST' }); } catch (err) { setError(`Full refresh failed: ${err.message}`); }
    setFullRefreshing((s) => { const n = new Set(s); n.delete(id); return n; });
    load();
  };

  // Expired accounts are never useful: drop them, and providers left empty.
  const { providers: all, hiddenAccounts } = useMemo(() => {
    let hidden = 0;
    const out = [];
    for (const p of data?.providers || []) {
      const kept = p.accounts.filter((a) => a.excluded !== 'expired');
      hidden += p.accounts.length - kept.length;
      if (kept.length) out.push({ ...p, accounts: kept });
    }
    return { providers: out, hiddenAccounts: hidden };
  }, [data]);
  const shown = useMemo(() => {
    if (filter === 'fresh') return all.filter((p) => p.state === 'fresh');
    if (filter === 'usable') return all.filter((p) => !['unavailable', 'no_games'].includes(p.state));
    return all;
  }, [all, filter]);

  const s = data?.settings;
  const fresh = all.filter((p) => p.state === 'fresh');
  const streams = fresh.reduce((n, p) => n + p.connections, 0);
  const accountsReady = fresh.reduce((n, p) => n + p.accounts.filter((a) => a.inRotation && a.fresh).length, 0);
  const gameChannels = fresh.reduce((n, p) => n + (p.gameChannels || 0), 0);

  const activity = !data ? '' : data.current
    ? `Refreshing ${data.current.host} now`
    : data.queue.length
      ? `${data.queue.length} provider${data.queue.length === 1 ? '' : 's'} waiting: ${data.queue.map((q) => q.host).join(', ')}`
      : s?.paused
        ? 'Paused. Play still refreshes on demand.'
        : `Idle. Every 30 minutes it tops up any provider older than ${Math.round(data.freshMinutes / 60)} hours.`;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex" role="dialog" aria-modal="true" aria-labelledby="listings-title">
      <button type="button" aria-label="Close game listings" tabIndex={-1} className="absolute inset-0 w-full h-full cursor-default" style={{ background: 'rgba(0,0,0,0.5)' }} onClick={onClose} />
      <div className="relative ml-auto h-full w-[min(640px,100vw)] flex flex-col" style={{ background: C.ground, borderLeft: `1px solid ${C.line}`, boxShadow: '-24px 0 60px -20px rgba(0,0,0,0.8)' }}>
        <div className="flex-1 overflow-y-auto" style={{ scrollbarWidth: 'thin', scrollbarColor: `${C.raised} transparent` }}>
          {/* Summary: the one number that matters, then what it is doing. */}
          <header className="px-7 pt-6 pb-5 border-b" style={{ borderColor: C.line }}>
            <div className="flex items-center gap-2">
              <h2 id="listings-title" className="text-[21px] font-semibold flex-1" style={{ color: C.text }}>Game listings</h2>
              {s && <Button onClick={() => saveSettings({ paused: !s.paused })} disabled={busy}>{s.paused ? 'Resume' : 'Pause'}</Button>}
              <Button primary onClick={runNow} disabled={busy || !data || Boolean(data.current)} title="Refresh stale providers now until the target is met">Top up now</Button>
              <button type="button" onClick={onClose} aria-label="Close game listings" className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-white/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70" style={{ color: C.dim }}>
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
            {error && <p className="mt-3 px-3 py-2 rounded-lg text-[13.5px]" style={{ background: 'rgba(248,113,113,0.14)', color: '#fecaca' }}>{error}</p>}
            {data && s && (
              <>
                <div className="flex items-end gap-x-8 gap-y-3 flex-wrap mt-5">
                  <div>
                    <div className="text-[46px] font-bold leading-none tabular-nums" style={{ color: C.text }}>{streams}</div>
                    <div className="text-[15px] mt-1.5" style={{ color: C.dim }}>streams you can run on today's games</div>
                  </div>
                  <div className="text-[15px] leading-relaxed tabular-nums" style={{ color: C.dim }}>
                    <div><b style={{ color: fresh.length >= s.targetProviders ? C.ok : C.warn }}>{fresh.length} of {s.targetProviders}</b> providers fresh</div>
                    <div>{accountsReady} accounts · {gameChannels.toLocaleString()} game channels</div>
                  </div>
                </div>
                <p className="mt-4 text-[14px] flex items-center gap-2" style={{ color: C.dim }}>
                  {data.current && (
                    <svg className="animate-spin flex-shrink-0" width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" opacity="0.25" /><path fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                  )}
                  {activity}
                </p>
                {data.recent.length > 0 && (
                  <ul className="mt-2 space-y-1 text-[13px] tabular-nums" style={{ color: C.faint }}>
                    {data.recent.slice(0, 3).map((r, i) => (
                      <li key={i} className="flex gap-2">
                        <span style={{ color: r.ok ? C.ok : C.bad }}>{r.ok ? 'Done' : 'Failed'}</span>
                        <span className="min-w-0 break-words">{r.host} · {r.ok ? `${r.channels.toLocaleString()} channels to ${r.accounts} accounts` : r.error} · {Math.round(r.ms / 1000)}s · {ago(r.at, now)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </header>

          {!data ? (
            <div className="px-7 py-10 text-[15px]" style={{ color: C.dim }}>Loading game listings…</div>
          ) : (
            <>
              <section className="px-7 pt-5 pb-3 border-b" style={{ borderColor: C.line }} aria-labelledby="listings-amount">
                <h3 id="listings-amount" className="text-[16px] font-semibold" style={{ color: C.text }}>How much to keep fresh</h3>
                <Stepper id="listings-providers" label="Providers" hint="Different providers carry different games. More providers, more games found." value={s.targetProviders} min={1} max={30} busy={busy} onChange={(v) => saveSettings({ targetProviders: v })} />
                <Stepper id="listings-accounts" label="Accounts per provider" hint="Each account adds connections: more games at once, and backups when a feed drops." value={s.accountsPerProvider} min={1} max={20} busy={busy} onChange={(v) => saveSettings({ accountsPerProvider: v })} />
              </section>

              <section className="px-7 py-5 border-b" style={{ borderColor: C.line }} aria-labelledby="listings-what">
                <h3 id="listings-what" className="text-[16px] font-semibold" style={{ color: C.text }}>What gets refreshed</h3>
                <p className="mt-1 text-[14px] leading-snug" style={{ color: C.dim }}>
                  Sports and events always: ESPN+, PPV, league passes, college, soccer, motorsport. Add any other category below and it joins every background refresh.
                </p>
                {s.extraCategories.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {s.extraCategories.map((c) => (
                      <span key={c} className="inline-flex items-center gap-1 h-8 pl-3 pr-1 rounded-full text-[13.5px] font-medium" style={{ background: 'rgba(255,255,255,0.1)', color: C.text }}>
                        {c}
                        <button type="button" aria-label={`Stop refreshing ${c}`} disabled={busy} onClick={() => saveSettings({ extraCategories: s.extraCategories.filter((x) => x !== c) })} className="w-6 h-6 rounded-full hover:bg-white/[0.14] flex items-center justify-center" style={{ color: C.dim }}>
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M6 6l12 12M18 6L6 18" /></svg>
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="mt-3">
                  <CategoryPicker selected={s.extraCategories} busy={busy} onChange={(next) => saveSettings({ extraCategories: next })} />
                </div>
                <p className="mt-2 text-[13px] leading-snug" style={{ color: C.faint }}>
                  Regular channels rarely change names. To reload everything on one account, open its provider below and use Full refresh.
                </p>
              </section>

              <section className="px-7 pt-5 pb-8" aria-labelledby="listings-providers-title">
                <div className="flex items-center gap-3 flex-wrap">
                  <h3 id="listings-providers-title" className="text-[16px] font-semibold flex-1" style={{ color: C.text }}>
                    Providers <span className="tabular-nums font-medium" style={{ color: C.faint }}>{shown.length}</span>
                  </h3>
                  <div className="flex gap-1" role="group" aria-label="Show providers">
                    {[['usable', 'Usable'], ['fresh', 'Fresh'], ['all', 'All']].map(([id, l]) => (
                      <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={filter === id} className="h-8 px-3.5 rounded-full text-[13px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70" style={{ background: filter === id ? C.text : 'rgba(255,255,255,0.09)', color: filter === id ? C.ground : C.dim }}>{l}</button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-3 text-[13px]" style={{ color: C.dim }}>
                  <span className="inline-flex items-center gap-1.5"><Square kind="fresh" /> fresh, in use</span>
                  <span className="inline-flex items-center gap-1.5"><Square kind="stale" /> in use, stale</span>
                  <span className="inline-flex items-center gap-1.5"><Square kind="spare" /> spare</span>
                  <span className="inline-flex items-center gap-1.5"><Square kind="skipped" /> skipped</span>
                </div>
                <p className="mt-2 text-[13px]" style={{ color: C.faint }}>
                  In refresh order, best first. Click a provider to see its accounts.
                  {hiddenAccounts > 0 && ` ${hiddenAccounts} expired account${hiddenAccounts === 1 ? ' is' : 's are'} hidden.`}
                </p>
                <ul className="mt-1">
                  {shown.map((p) => (
                    <ProviderRow key={p.host} p={p} now={now} perProvider={s.accountsPerProvider} onRefresh={refreshProvider} onFullRefresh={fullRefresh} fullRefreshing={fullRefreshing} />
                  ))}
                  {shown.length === 0 && <li className="py-6 text-[14px]" style={{ color: C.faint }}>No providers match this filter.</li>}
                </ul>
              </section>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
