import React, { useState } from 'react';
import { todoByHost } from './bulkTodo';

const fmt = (n) => n.toLocaleString();

/**
 * The bulk add to-do list (BulkAdd/bulkTodo.js): accounts parked for later, by server.
 * Loading a batch replaces what's in the box with it and parses it, ready to check.
 */
export default function TodoPanel({ items, batchSize, busy, onLoad, onDiscard }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const hosts = todoByHost(items);
  const take = Math.min(batchSize, items.length);
  return (
    <section className="rounded-lg border border-slate-800 bg-slate-900/40" aria-label="To-do list">
      <div className="flex items-center gap-3 flex-wrap px-3 py-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="inline-flex items-center gap-2 text-xs text-slate-300 hover:text-slate-100"
        >
          <span className={`transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden>▸</span>
          <span className="font-semibold">To-do list</span>
          <span className="text-slate-500">{fmt(items.length)} account{items.length === 1 ? '' : 's'} on {fmt(hosts.length)} server{hosts.length === 1 ? '' : 's'}</span>
        </button>
        <span className="flex-1" />
        <button
          type="button"
          disabled={busy}
          onClick={() => onLoad(null, take)}
          title={busy ? 'Wait for the current check or add to finish.' : 'Replaces what is in the box with these, from the biggest servers first.'}
          className="h-7 px-3 rounded-md border border-cyan-500/40 bg-cyan-500/10 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/20 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Load next {fmt(take)}
        </button>
      </div>
      {open && (
        <ul className="border-t border-slate-800 max-h-64 overflow-y-auto divide-y divide-slate-800/70">
          {hosts.map(({ host, count }) => (
            <li key={host} className="flex items-center gap-3 px-3 py-1.5 text-xs">
              <span className="min-w-0 flex-1 truncate font-mono text-slate-300">{host}</span>
              <span className="tabular-nums text-slate-500">{fmt(count)}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => onLoad(host, Math.min(batchSize, count))}
                className="h-6 px-2 rounded text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/15 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Load {fmt(Math.min(batchSize, count))}
              </button>
              <button
                type="button"
                onClick={() => onDiscard(host)}
                aria-label={`Remove ${host} from the to-do list`}
                className="h-6 px-2 rounded text-[11px] text-slate-500 hover:text-rose-200 hover:bg-rose-500/10"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
