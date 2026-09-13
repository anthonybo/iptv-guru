import React, { useEffect, useRef } from 'react';
import { getAccountLabel, formatExpDate } from './utils';

/**
 * Confirmation for deleting a whole status bucket.
 *
 * A modal is the right shape here precisely because this is the case modals
 * exist for: 41 irreversible deletions across two dozen hosts, where the user
 * needs protected focus and needs to see WHAT is going before agreeing. The
 * inline confirm DomainSection uses is correct for one host; it cannot show the
 * spread of a bucket-wide delete.
 *
 * Everything destructive is stated before the button, and the button carries
 * the count rather than the word "Confirm" — so a misclick from muscle memory
 * still reads what it is about to do.
 */
const BulkDeleteModal = ({
  open,
  tabLabel,
  sources,
  groups,
  deleting,
  progress,
  elapsedMs,
  onCancel,
  onConfirm,
}) => {
  const cancelRef = useRef(null);

  // Escape closes, and focus lands on Cancel rather than Delete — the safe
  // option should be the one a reflexive Enter hits.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !deleting) onCancel();
    };
    document.addEventListener('keydown', onKey);
    cancelRef.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [open, deleting, onCancel]);

  if (!open) return null;

  const count = sources.length;
  const hostCount = groups.length;
  const channelTotal = sources.reduce((n, s) => n + (s.channel_count || 0), 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-delete-title"
      onClick={deleting ? undefined : onCancel}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-red-500/30 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 border-b border-red-500/30 bg-red-950/40 px-6 py-4">
          <svg className="mt-0.5 h-5 w-5 shrink-0 text-red-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          <div className="min-w-0">
            <h3 id="bulk-delete-title" className="text-lg font-semibold text-red-50">
              {deleting
                ? `Deleting ${progress.done}/${progress.total} sources… (${Math.floor(elapsedMs / 1000)}s)`
                : `Delete ${count} ${tabLabel.toLowerCase()} ${count === 1 ? 'source' : 'sources'}?`}
            </h3>
            <p className="mt-1 text-sm text-red-200/80">
              Their channels, EPG matches and stored media are deleted too. This cannot be undone.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-5 border-b border-slate-800 bg-slate-950/40 px-6 py-3 text-xs text-slate-400">
          <span><span className="font-mono tabular-nums text-slate-100">{count}</span> sources</span>
          <span><span className="font-mono tabular-nums text-slate-100">{hostCount}</span> {hostCount === 1 ? 'host' : 'hosts'}</span>
          <span><span className="font-mono tabular-nums text-slate-100">{channelTotal.toLocaleString()}</span> channels</span>
        </div>

        {/* The actual list. Scrolls rather than truncating: agreeing to delete
            something you were not shown is the failure this modal exists to
            prevent. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          <ul className="space-y-4">
            {groups.map((g) => (
              <li key={g.key}>
                <div className="flex items-baseline justify-between gap-3 border-b border-slate-800 pb-1.5">
                  <span className="truncate text-sm font-medium text-slate-200">{g.domain}</span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    {g.sources.length}
                  </span>
                </div>
                <ul className="mt-1.5 space-y-1">
                  {g.sources.map((s) => {
                    const exp = formatExpDate(s.exp_date);
                    return (
                      <li key={s.id} className="flex items-baseline justify-between gap-3 text-xs">
                        <span className="truncate text-slate-400">{getAccountLabel(s)}</span>
                        <span className="flex shrink-0 items-baseline gap-3 font-mono tabular-nums text-slate-500">
                          {s.channel_count ? <span>{s.channel_count.toLocaleString()} ch</span> : null}
                          {exp ? <span className="text-violet-300/70">{exp}</span> : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-950/60 px-6 py-4">
          {deleting ? (
            <span className="text-xs text-amber-300">
              Working — large catalogs can take a minute. Don't refresh.
            </span>
          ) : (
            <>
              <button
                type="button"
                ref={cancelRef}
                onClick={onCancel}
                className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/70"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onConfirm}
                className="inline-flex items-center gap-2 rounded-lg bg-red-500/90 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-red-950/40 transition-colors hover:bg-red-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
              >
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
                Delete {count} {count === 1 ? 'source' : 'sources'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default BulkDeleteModal;
