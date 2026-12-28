import React from 'react';
import {
  SORTS, accountKey, connectionCounts, isExpired, isMaxedOut, isNotWorking, isWorking, sortedIndexes,
} from '../../hooks/useAccountCheck';
import { renderPreviewRow } from './PreviewRow';

// The parsed list: check progress, counts, selection filters, expiry/connection
// filters, the rows, and the Add button.
const PreviewPanel = ({
  preview, parsed, accountCheck, checkingExisting, passesFilters,
  sortMode, setSortMode, minDays, setMinDays, minConns, setMinConns, hideFull = false, setHideFull,
  setAllSelection, toggleEntry, handleRemove, handleRemoveExpired, handleRemoveNotWorking, handleSubmit,
  unfinishedCount = 0, finishChecking, batchSize = 100, setBatchSize, splitBatch,
}) => {
  const total = preview.length;
  const existingCount = preview.filter((e) => e.alreadyExists).length;
  const newCount = total - existingCount;
  const selectedCount = preview.filter((e) => e.selected && passesFilters(e)).length;
  const shown = sortedIndexes(preview, accountCheck.results, sortMode).filter((i) => passesFilters(preview[i]));
  const conns = connectionCounts(preview, accountCheck.results);
  // The batch is always smaller than the list, so Split always has something to park.
  const batchN = Math.max(1, Math.min(batchSize, total - 1));
  const maxedCount = preview.filter((e) => { const r = accountCheck.results[accountKey(e)]; return isWorking(r) && isMaxedOut(r); }).length;
  // The expiry slider reaches the longest-lasting working account (2026-12-10: it stopped
  // at 1 year while accounts ran 2+ years), in whole months, at least a year, at most 10.
  const nowMs = Date.now();
  const longest = preview.reduce((m, e) => {
    const r = accountCheck.results[accountKey(e)];
    return isWorking(r) && r.expDate ? Math.max(m, (r.expDate * 1000 - nowMs) / 86400000) : m;
  }, 0);
  const dayMax = Math.min(3650, Math.max(365, Math.ceil(longest / 30) * 30));
  const dayStops = [30, 90, 180, 365, 730, 1095, 1460].filter((d) => d <= dayMax);
  const daysLabel = (d) => (d >= 365 ? `${+(d / 365).toFixed(1)} yr` : `${d}d`);
  const connStops = [1, 2, 3, 4, 5].filter((n) => n <= conns.max);
  const { summary } = accountCheck;
  const countTotal = summary.counting + summary.counted;
  const testTotal = summary.testing + summary.tested;
  const now = summary.testingNow;
  const testingLine = now && (now.total
    ? `${now.label}: channel ${Math.min(now.done + 1, now.total)} of ${now.total}${now.channel ? ` (${now.channel})` : ''}`
    : now.stage ? `${now.label}: ${now.stage}` : null);
  const showProgress = summary.running || summary.counting > 0 || summary.testing > 0;
  const canSubmit = selectedCount > 0;
  const expiredCount = preview.filter((e) => isExpired(accountCheck.results[accountKey(e)])).length;
  const notWorkingCount = preview.filter((e) => isNotWorking(accountCheck.results[accountKey(e)])).length;

  const filterButton = (mode, label) => {
    const isActive =
      (mode === 'all' && selectedCount === total && total > 0)
      || (mode === 'none' && selectedCount === 0)
      || (mode === 'new' && selectedCount === newCount && preview.every((e) => e.selected === !e.alreadyExists))
      || (mode === 'working' && preview.every((e) => e.selected === (!e.alreadyExists && isWorking(accountCheck.results[accountKey(e)]))));
    return (
      <button
        type="button"
        onClick={() => setAllSelection(mode)}
        className={`px-3 py-1.5 text-xs font-semibold tracking-wide transition-colors ${
          isActive
            ? 'bg-slate-800 text-slate-100 shadow-[inset_0_0_0_1px_rgba(148,163,184,0.25)]'
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        {label}
      </button>
    );
  };

  return (
    <section className="space-y-4">
      {showProgress && (
        // Pinned to the top of the scrolling modal so progress stays in view over a long list.
        <div className="sticky -top-5 z-20 -mx-1 -mt-5 px-1 pt-5 pb-2 bg-slate-950/95 backdrop-blur-sm" role="status" aria-live="polite">
          <div className="rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 space-y-2">
            <div>
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                <span>
                  {summary.running ? 'Checking accounts' : 'Accounts checked'}{' '}
                  <span className="font-semibold text-slate-100 tabular-nums">{summary.done} / {summary.total}</span>
                </span>
                {summary.running && (
                  <button type="button" onClick={accountCheck.stop} className="text-slate-400 hover:text-slate-200 underline underline-offset-2">Stop</button>
                )}
              </div>
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-cyan-400 transition-[width] duration-300"
                  style={{ width: `${summary.total ? (summary.done / summary.total) * 100 : 0}%` }}
                  role="progressbar"
                  aria-label="Accounts checked"
                  aria-valuemin={0}
                  aria-valuemax={summary.total}
                  aria-valuenow={summary.done}
                />
              </div>
            </div>
            {countTotal > 0 && (
              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                  <span>
                    Counting channels{' '}
                    <span className="font-semibold text-slate-100 tabular-nums">{summary.counted} / {countTotal}</span>
                  </span>
                  {summary.counting > 0 && (
                    <button type="button" onClick={accountCheck.stop} className="text-slate-400 hover:text-slate-200 underline underline-offset-2">Skip</button>
                  )}
                </div>
                <div className="h-1 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-slate-400 transition-[width] duration-300"
                    style={{ width: `${(summary.counted / countTotal) * 100}%` }}
                    role="progressbar"
                    aria-label="Channels counted"
                    aria-valuemin={0}
                    aria-valuemax={countTotal}
                    aria-valuenow={summary.counted}
                  />
                </div>
              </div>
            )}
            {testTotal > 0 && (
              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                  <span>
                    Testing streams{' '}
                    <span className="font-semibold text-slate-100 tabular-nums">{summary.tested} / {testTotal}</span>
                    {testingLine && <span className="text-slate-500"> · {testingLine}</span>}
                  </span>
                  {summary.testing > 0 && (
                    <button type="button" onClick={accountCheck.stop} className="text-slate-400 hover:text-slate-200 underline underline-offset-2">Stop</button>
                  )}
                </div>
                <div className="h-1 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full bg-emerald-400/80 transition-[width] duration-300 ${summary.testing > 0 ? 'animate-pulse' : ''}`}
                    // Moves per channel, not per account; a sliver pulses while the first one runs.
                    style={{ width: `${Math.max(((summary.tested + summary.testingFraction) / testTotal) * 100, summary.testing > 0 ? 2 : 0)}%` }}
                    role="progressbar"
                    aria-label="Streams tested"
                    aria-valuemin={0}
                    aria-valuemax={testTotal}
                    aria-valuenow={summary.tested}
                    aria-valuetext={testingLine ? `${summary.tested} of ${testTotal}, ${testingLine}` : undefined}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h4 className="text-base font-semibold text-slate-100">Preview</h4>
          <div className="mt-1 flex items-center gap-3 text-xs tracking-wide">
            <span className="text-emerald-300/90">
              <span className="font-semibold text-emerald-200">{newCount}</span> new
            </span>
            {existingCount > 0 && (
              <>
                <span className="text-slate-700">·</span>
                <span className="text-amber-300/90">
                  <span className="font-semibold text-amber-200">{existingCount}</span> already added
                </span>
              </>
            )}
            <span className="text-slate-700">·</span>
            <span className="text-slate-500">
              <span className="font-semibold text-slate-300">{total}</span> total
            </span>
            {checkingExisting && (
              <>
                <span className="text-slate-700">·</span>
                <span className="inline-flex items-center gap-1.5 text-slate-500">
                  <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={4} />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  Checking existing…
                </span>
              </>
            )}
            {accountCheck.summary.total > 0 && (
              <>
                <span className="text-slate-700">·</span>
                {accountCheck.summary.running ? (
                  <span className="inline-flex items-center gap-2 text-cyan-300/90">
                    Checking accounts {accountCheck.summary.done}/{accountCheck.summary.total}
                    <button type="button" onClick={accountCheck.stop} className="text-slate-400 hover:text-slate-200 underline underline-offset-2">
                      Stop
                    </button>
                  </span>
                ) : (
                  <span className="text-slate-400">
                    <span className="font-semibold text-emerald-200">{accountCheck.summary.working}</span> working
                    {accountCheck.summary.problems > 0 && (
                      <>, <span className="font-semibold text-rose-300">{accountCheck.summary.problems}</span> expired or failing</>
                    )}
                    {accountCheck.summary.notChecked > 0 && (
                      <>, <span className="font-semibold text-amber-300">{accountCheck.summary.notChecked}</span> not checked (server refusing)</>
                    )}
                    {accountCheck.summary.counting > 0 && (
                      <span className="text-slate-500">
                        {' '}· counting channels ({accountCheck.summary.counting} left){' '}
                        <button type="button" onClick={accountCheck.stop} className="text-slate-400 hover:text-slate-200 underline underline-offset-2">Skip</button>
                      </span>
                    )}
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
        {unfinishedCount > 0 && (
          <button
            type="button"
            onClick={finishChecking}
            title="The page reloaded before these were checked. Checks only these; the results you already have stay."
            className="h-8 px-3 rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/20 hover:border-cyan-400/60 transition-colors"
          >
            Finish checking ({unfinishedCount})
          </button>
        )}
        {expiredCount > 0 && (
          <button
            type="button"
            onClick={handleRemoveExpired}
            className="h-8 px-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 hover:border-rose-400/60 transition-colors"
          >
            Remove expired ({expiredCount})
          </button>
        )}
        {notWorkingCount > 0 && (
          <button
            type="button"
            onClick={handleRemoveNotWorking}
            title="Expired, login rejected, unreachable, or no video on the test stream. Accounts not tested yet, or not checked because their server was refusing, stay."
            className="h-8 px-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 hover:border-rose-400/60 transition-colors"
          >
            Remove not working ({notWorkingCount})
          </button>
        )}
        {accountCheck.summary.done > 0 && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-400">
            Sort
            <select
              aria-label="Sort accounts"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value)}
              className="h-8 rounded-lg border border-slate-800 bg-slate-900/60 px-2 text-xs font-semibold text-slate-200 focus:outline-none focus:border-slate-600"
            >
              {Object.entries(SORTS).map(([key, { label }]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </label>
        )}
        <div className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900/60 overflow-hidden divide-x divide-slate-800">
          {accountCheck.summary.done > 0 && filterButton('working', 'Only working')}
          {filterButton('new', 'Only new')}
          {filterButton('all', 'All')}
          {filterButton('none', 'None')}
        </div>
        </div>
      </div>

      {existingCount > 0 && (
        <p className="text-xs text-slate-500 leading-relaxed">
          Already-added accounts are unchecked by default. Re-checking one will re-download its channels and refresh account info.
        </p>
      )}

      {parsed?.errors?.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100 space-y-1">
          {parsed.errors.map((err, i) => (
            <div key={i}>
              <span className="font-semibold">Line {err.line}:</span> {err.reason}
              <div className="text-amber-300/80 truncate">{err.text}</div>
            </div>
          ))}
        </div>
      )}

      {/* Any list over 10 (2026-12-11: 75 accounts showed no bar while it needed more than the default 100). */}
      {total > 10 && splitBatch && (
        <div className="flex items-center gap-2 flex-wrap rounded-lg border border-cyan-500/25 bg-cyan-500/5 px-3 py-2 text-xs text-slate-300">
          <span>Try a batch first: work on</span>
          <input
            type="number"
            min={10}
            max={total - 1}
            step={10}
            value={batchN}
            onChange={(e) => setBatchSize(Math.max(1, Math.min(total - 1, Number(e.target.value) || 1)))}
            aria-label="Batch size"
            className="w-20 h-7 rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100 tabular-nums"
          />
          <span>of {total.toLocaleString()} now and park the other {(total - batchN).toLocaleString()} on the to-do list, by server.</span>
          <button
            type="button"
            onClick={() => splitBatch(batchN)}
            title="Keeps the accounts passing your filters first. Accounts already added or found not working aren't parked."
            className="h-7 px-3 rounded-md border border-cyan-500/40 bg-cyan-500/10 font-semibold text-cyan-100 hover:bg-cyan-500/20"
          >
            Split
          </button>
        </div>
      )}

      {accountCheck.summary.done > 0 && (
        <div className="flex items-center gap-3 flex-wrap rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-2">
          <label htmlFor="bulk-min-days" className="text-xs text-slate-400 shrink-0">Expires in at least</label>
          <input
            id="bulk-min-days"
            type="range"
            min={0}
            max={dayMax}
            step={5}
            value={Math.min(minDays, dayMax)}
            onChange={(e) => setMinDays(Number(e.target.value))}
            aria-label="Minimum days until expiry"
            aria-valuetext={minDays ? `${minDays} days` : 'any'}
            className="flex-1 min-w-[10rem] accent-cyan-400 cursor-pointer"
          />
          <span className="text-xs font-semibold text-slate-100 tabular-nums w-20 text-right">
            {minDays ? (minDays >= 365 ? `${daysLabel(minDays)}+` : `${minDays}+ days`) : 'Any'}
          </span>
          <div className="flex gap-1">
            {dayStops.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setMinDays(minDays === d ? 0 : d)}
                className={`h-6 px-2 rounded text-[11px] font-semibold transition-colors ${
                  minDays === d ? 'bg-cyan-500/20 text-cyan-100' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                {daysLabel(d)}
              </button>
            ))}
          </div>
          {conns.max > 1 && (
            <div className="w-full flex items-center gap-3 flex-wrap pt-1">
              <label htmlFor="bulk-min-conns" className="text-xs text-slate-400 shrink-0">At least</label>
              <input
                id="bulk-min-conns"
                type="range"
                min={0}
                max={conns.max}
                step={1}
                value={Math.min(minConns, conns.max)}
                onChange={(e) => setMinConns(Number(e.target.value))}
                aria-label="Minimum connections"
                aria-valuetext={minConns ? `${minConns} or more connections` : 'any'}
                className="flex-1 min-w-[10rem] accent-cyan-400 cursor-pointer"
              />
              <span className="text-xs font-semibold text-slate-100 tabular-nums w-28 text-right">
                {minConns ? `${minConns}+ conn (${conns.atLeast[minConns] ?? 0})` : 'Any conn'}
              </span>
              <div className="flex gap-1">
                {connStops.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setMinConns(minConns === n ? 0 : n)}
                    title={`${conns.atLeast[n]} working accounts allow ${n} or more`}
                    className={`h-6 px-2 rounded text-[11px] font-semibold transition-colors ${
                      minConns === n ? 'bg-cyan-500/20 text-cyan-100' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    {n}+
                  </button>
                ))}
              </div>
            </div>
          )}
          {setHideFull && (
            <label className="w-full inline-flex items-center gap-2 pt-1 text-xs text-slate-400 cursor-pointer select-none">
              <input type="checkbox" checked={hideFull} onChange={(e) => setHideFull(e.target.checked)} className="accent-cyan-400" />
              Hide maxed out
              <span className="text-slate-500">
                (all connections in use, like 1/1{maxedCount ? ` · ${maxedCount} now` : ''})
              </span>
            </label>
          )}
          {(minDays > 0 || minConns > 0 || hideFull) && (
            <span className="w-full text-[11px] text-slate-500">
              Showing {shown.length} of {total}. Hidden accounts don't match the filters, are expired, or failed the check, and won't be added or stream-tested
              {summary.held > 0 ? ` (${summary.held} waiting; they're tested if you loosen the filters)` : ''}.
            </span>
          )}
        </div>
      )}

      {total > 0 && (
        <div className="space-y-1.5">
          {shown.map((i) => renderPreviewRow(preview[i], i, { accountCheck, toggleEntry, handleRemove }))}
        </div>
      )}

      {total > 0 && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <div className="text-xs text-slate-500">
            {canSubmit
              ? `${selectedCount} of ${total} selected`
              : 'Nothing selected — check at least one source to continue'}
          </div>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 via-emerald-600 to-green-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-900/40 transition-all hover:shadow-xl hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:brightness-90"
          >
            {canSubmit
              ? `Add ${selectedCount} Source${selectedCount === 1 ? '' : 's'}`
              : 'Add Sources'}
          </button>
        </div>
      )}
    </section>
  );
};

export default PreviewPanel;
