import React, { useEffect, useMemo, useRef, useState } from 'react';
import { parseBulkSources } from '../utils/bulkSourceParser';
import iptvSourcesService from '../services/iptvSourcesService';
import {
  accountKey, isExpired, isNotWorking, isWorking, meetsFreeConnection, meetsMinConnections, meetsMinDays, useAccountCheck,
} from '../hooks/useAccountCheck';
import { MAX_CONCURRENT, matchExisting } from './BulkAdd/bulkAddHelpers';
import { useBulkLoadQueue } from './BulkAdd/useBulkLoadQueue';
import { clearDraft, describeForLog, loadDraft, saveDraft, settleResults } from './BulkAdd/bulkDraft';
import { addToTodo, hostOf, loadTodo, takeFromTodo, toLine } from './BulkAdd/bulkTodo';
import TodoPanel from './BulkAdd/TodoPanel';
import EditPanel from './BulkAdd/EditPanel';
import PreviewPanel from './BulkAdd/PreviewPanel';
import ProgressPanel from './BulkAdd/ProgressPanel';

const BulkAddSources = ({ onSourceCompleted, onAllDone, onBulkProgressChange, incomingText, onIncomingTextUsed }) => {
  // What this tab had before a page reload, if anything (see BulkAdd/bulkDraft.js).
  const [draft] = useState(() => loadDraft());
  const [rawText, setRawText] = useState(draft?.rawText || '');
  // Text sent from the window's Decode goes below what is already there, once:
  // StrictMode runs this twice on mount, and the window clears it once taken.
  const takenText = useRef(null);
  useEffect(() => {
    if (!incomingText?.text || takenText.current === incomingText.nonce) return;
    takenText.current = incomingText.nonce;
    setRawText((prev) => (prev.trim() ? `${prev.replace(/\s+$/, '')}\n${incomingText.text}` : incomingText.text));
    if (onIncomingTextUsed) onIncomingTextUsed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingText?.nonce]);
  const [defaultPortal, setDefaultPortal] = useState(draft?.defaultPortal || '');
  const [parsed, setParsed] = useState(draft?.parsed || null);
  const accountCheck = useAccountCheck();
  // ─── Progress-panel view state ─────────────────────────────────────
  // The user is staring at 39 rows in a modal — they need filters,
  // collapsible host groups, and an error-fingerprint summary so 24
  // identical HTTP 512 failures don't drown the readable rows. These
  // bits only affect rendering; the EventSource pipe + queue pump
  // don't see them.
  const [progressFilter, setProgressFilter] = useState('all'); // 'all' | 'loading' | 'failed' | 'done' | 'queued'
  // Hosts collapse to a single header row when toggled off. Default
  // is expanded for everything — but a user reviewing 100+ rows can
  // collapse a host they've already triaged.
  const [collapsedHosts, setCollapsedHosts] = useState(() => new Set());
  // Each unique error message has its own group card. Expanded =
  // shows the affected source list. Collapsed by default — the
  // header chip + count is the user's primary signal; the list is
  // there if they want to drill in.
  const [expandedErrorGroups, setExpandedErrorGroups] = useState(() => new Set());
  // Format-reference drawer in the edit panel. Closed by default;
  // the textarea is the primary affordance and the help is a
  // disclosable secondary layer.
  const [showFormatExamples, setShowFormatExamples] = useState(false);

  const {
    phase, setPhase, entryStates, setEntryStates, now,
    eventSourcesRef, completedNotifiedRef, queueRef,
    doneCount, failedCount, activeCount, waitingCount,
    pumpQueue,
  } = useBulkLoadQueue({ onSourceCompleted, onAllDone, onBulkProgressChange, accountCheck });

  const hasPreview = parsed && (parsed.entries.length > 0 || parsed.errors.length > 0);
  const preview = useMemo(() => parsed?.entries || [], [parsed]);

  const [parsing, setParsing] = useState(false);
  const [checkingExisting, setCheckingExisting] = useState(false);
  // Bumps whenever a new parse starts so a slow in-flight getUserSources call
  // from the previous click can't clobber a fresh preview when it finally returns.
  const parseTokenRef = useRef(0);
  const [sortMode, setSortMode] = useState(draft?.sortMode || 'pasted');
  const [minDays, setMinDays] = useState(draft?.minDays || 0);
  // At least this many connections; 0 = any.
  const [minConns, setMinConns] = useState(draft?.minConns || 0);
  // Hide accounts whose connections are all in use (kept across parses).
  const [hideFull, setHideFull] = useState(Boolean(draft?.hideFull));
  // Accounts hidden by the expiry or connection slider are not added, and not tested.
  const passes = (r) => meetsMinDays(r, minDays) && meetsMinConnections(r, minConns) && meetsFreeConnection(r, hideFull);
  const passesFilters = (entry) => passes(accountCheck.results[accountKey(entry)]);
  const { setWanted } = accountCheck;
  useEffect(() => {
    setWanted((minDays || minConns || hideFull)
      ? (_entry, r) => meetsMinDays(r, minDays) && meetsMinConnections(r, minConns) && meetsFreeConnection(r, hideFull)
      : null);
  }, [setWanted, minDays, minConns, hideFull]);

  // After a reload: put the saved check results back and look again at which accounts
  // already exist, so any added just before the reload come back unticked.
  useEffect(() => {
    if (!draft?.parsed) return;
    const settled = settleResults(draft.results);
    console.info(`[BulkAdd] restored after reload: ${draft.parsed.entries.length} accounts, `
      + `${Object.values(settled).filter((r) => r.state === 'done').length} checked, `
      + `${draft.parsed.entries.filter((e) => e.selected).length} ticked`);
    accountCheck.restore(settled);
    parseTokenRef.current += 1;
    markExisting(parseTokenRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the draft current, at most once a second: a running check changes results
  // several times a second, so waiting for a quiet moment could mean never saving.
  // A finished add clears it.
  const draftRef = useRef(null);
  const saveTimer = useRef(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  draftRef.current = { rawText, defaultPortal, parsed, results: accountCheck.results, sortMode, minDays, minConns, hideFull };
  useEffect(() => {
    if (phase === 'finished') { clearTimeout(saveTimer.current); saveTimer.current = null; clearDraft(); return; }
    if (saveTimer.current) return;
    saveTimer.current = setTimeout(() => { saveTimer.current = null; saveDraft(draftRef.current); }, 1000);
  }, [phase, rawText, defaultPortal, parsed, accountCheck.results, sortMode, minDays, minConns, hideFull]);
  useEffect(() => () => {
    clearTimeout(saveTimer.current);
    if (draftRef.current && phaseRef.current !== 'finished') saveDraft(draftRef.current);
  }, []);

  // Accounts whose check a reload cut short: check just those, keeping the rest.
  const unfinished = preview.filter((e) => accountCheck.results[accountKey(e)]?.state === 'stopped');
  const finishChecking = () => accountCheck.start(unfinished, { keep: true });

  // Phase 2: background existing-source check. When it lands, merge the
  // alreadyExists / existingSource flags and flip selected off for dupes —
  // unless a newer parse has started in the meantime.
  const markExisting = (token) => {
    setCheckingExisting(true);
    iptvSourcesService.getUserSources()
      .then((existing) => {
        if (parseTokenRef.current !== token) return;
        setParsed((prev) => {
          if (!prev) return prev;
          const nextEntries = prev.entries.map((entry) => {
            const match = matchExisting(entry, existing);
            return {
              ...entry,
              alreadyExists: Boolean(match),
              existingSource: match || null,
              // Only flip selected off for freshly-discovered duplicates. If
              // the user manually toggled a row while we were waiting, respect
              // that — only auto-override the initial default-true state.
              selected: match ? false : entry.selected,
            };
          });
          return { ...prev, entries: nextEntries };
        });
      })
      .catch(() => {
        // Non-fatal — everything just stays marked as New.
      })
      .finally(() => {
        if (parseTokenRef.current === token) setCheckingExisting(false);
      });
  };

  // `text`: parse this instead of the box (a batch just loaded from the to-do list).
  const handleParse = (text) => {
    const source = typeof text === 'string' ? text : rawText;
    accountCheck.clear();
    setMinDays(0);
    setMinConns(0);
    setParsing(true);
    // Phase 1: synchronous regex parse. Renders immediately — no waiting on
    // the existing-sources HTTP call (which can queue behind backend DB work
    // during a bulk load and make Parse feel stuck).
    const result = parseBulkSources(source, { defaultPortal });
    const token = parseTokenRef.current + 1;
    parseTokenRef.current = token;
    setParsed({
      ...result,
      entries: result.entries.map((entry) => ({
        ...entry,
        alreadyExists: false,
        existingSource: null,
        selected: true,
      })),
    });
    setParsing(false);

    markExisting(token);
    return result.entries;
  };

  // Parse, then look up each account (status, expiry, connections, channels)
  // without adding anything.
  const handleParseAndCheck = () => {
    const entries = handleParse();
    if (entries.length) accountCheck.start(entries);
  };

  const setAllSelection = (mode) => {
    setParsed((prev) => {
      if (!prev) return prev;
      const nextEntries = prev.entries.map((entry) => {
        if (mode === 'all') return { ...entry, selected: true };
        if (mode === 'none') return { ...entry, selected: false };
        if (mode === 'working') return { ...entry, selected: !entry.alreadyExists && isWorking(accountCheck.results[accountKey(entry)]) };
        // 'new' — select only entries that don't already exist.
        return { ...entry, selected: !entry.alreadyExists };
      });
      return { ...prev, entries: nextEntries };
    });
  };

  const toggleEntry = (index) => {
    setParsed((prev) => {
      if (!prev) return prev;
      const nextEntries = prev.entries.map((entry, i) => (
        i === index ? { ...entry, selected: !entry.selected } : entry
      ));
      return { ...prev, entries: nextEntries };
    });
  };

  const handleReparse = () => {
    eventSourcesRef.current.forEach((es) => {
      try { es.close(); } catch (_err) { /* ignore */ }
    });
    eventSourcesRef.current = [];
    queueRef.current = { pending: [], active: 0 };
    completedNotifiedRef.current = false;
    accountCheck.clear();
    setParsed(null);
    setEntryStates([]);
    setPhase('edit');
  };

  const handleRemoveExpired = () => {
    setParsed((prev) => {
      if (!prev) return prev;
      return { ...prev, entries: prev.entries.filter((e) => !isExpired(accountCheck.results[accountKey(e)])) };
    });
  };

  // Expired, rejected, unreachable or no-video accounts; untested and not-checked ones stay.
  const handleRemoveNotWorking = () => {
    setParsed((prev) => {
      if (!prev) return prev;
      return { ...prev, entries: prev.entries.filter((e) => !isNotWorking(accountCheck.results[accountKey(e)])) };
    });
  };

  const handleRemove = (index) => {
    setParsed((prev) => {
      if (!prev) return prev;
      return { ...prev, entries: prev.entries.filter((_, i) => i !== index) };
    });
  };

  const handleSubmit = () => {
    const selected = preview.filter((entry) => entry.selected && passesFilters(entry));
    if (!selected.length) return;
    // The picks, in the server log: a reload mid-add once lost the 2 still waiting, unrecorded.
    console.info(`[BulkAdd] adding ${selected.length}: ${selected
      .map((e) => describeForLog(e, accountCheck.results[accountKey(e)])).join(' | ')}`);
    // Adding is the heavier job; don't keep querying providers alongside it.
    accountCheck.stop();
    completedNotifiedRef.current = false;
    const initial = selected.map((entry) => ({
      entry,
      status: 'pending',
      progress: 0,
      stage: null,
      message: selected.length > MAX_CONCURRENT ? 'Waiting for open slot…' : '',
      channelCount: 0,
      error: null,
      sessionId: null,
    }));
    setEntryStates(initial);
    setPhase('running');

    queueRef.current = {
      pending: selected.map((entry, idx) => ({ idx, entry })),
      active: 0,
    };
    pumpQueue();
  };

  // Re-queue every failed entry so the user can retry transient
  // rate-limits (which is exactly what the 24× HTTP 512 cluster in
  // their last bulk-add looked like). Reset the failed rows back to
  // 'pending' with cleared error/progress, then pump the queue.
  // Sources that are still loading or already done are left alone.
  const handleRetryFailed = () => {
    const failedIndices = entryStates
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.status === 'failed')
      .map(({ i }) => i);
    if (failedIndices.length === 0) return;

    completedNotifiedRef.current = false;
    setPhase('running');
    setEntryStates((prev) => prev.map((s, i) => {
      if (!failedIndices.includes(i)) return s;
      return {
        ...s,
        status: 'pending',
        progress: 0,
        stage: null,
        message: failedIndices.length > MAX_CONCURRENT ? 'Waiting for open slot…' : '',
        channelCount: 0,
        error: null,
        sessionId: null,
        startedAt: null,
        lastUpdatedAt: Date.now()
      };
    }));

    // Append the retried entries to the queue with their original
    // indices so the SSE-driven updateEntry calls still land on the
    // right row.
    queueRef.current.pending.push(
      ...failedIndices.map((i) => ({ idx: i, entry: entryStates[i].entry }))
    );
    pumpQueue();
  };

  // Drop everything that hasn't started yet. Sources already loading
  // run to completion (we can't tear down an in-flight backend job
  // from the client cleanly without losing the channels that already
  // imported). Pending entries get a 'cancelled' status so the user
  // sees a clear record of "this never got a chance" — distinct from
  // failed (which means it tried and the upstream rejected it).
  const handleCancelRemaining = () => {
    queueRef.current.pending = [];
    setEntryStates((prev) => prev.map((s) => {
      if (s.status !== 'pending') return s;
      return {
        ...s,
        status: 'failed',
        error: 'Cancelled before start',
        lastUpdatedAt: Date.now()
      };
    }));
  };

  const toggleHost = (host) => {
    setCollapsedHosts((prev) => {
      const next = new Set(prev);
      if (next.has(host)) next.delete(host); else next.add(host);
      return next;
    });
  };

  const toggleErrorGroup = (key) => {
    setExpandedErrorGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  // ─── Batches and the to-do list (BulkAdd/bulkTodo.js) ─────────────
  const [todo, setTodo] = useState(() => loadTodo());
  const [batchSize, setBatchSize] = useState(100);
  const todoBusy = accountCheck.summary.running || phase === 'running';

  // Keep a batch (the accounts passing the filters first, then pasted order) and park the
  // rest on the to-do list. Accounts already added or found not working aren't parked.
  const splitBatch = (n = batchSize) => {
    const results = accountCheck.results;
    const order = preview.map((_, i) => i).sort((a, b) => Number(!passesFilters(preview[a])) - Number(!passesFilters(preview[b])) || a - b);
    const keep = new Set(order.slice(0, n));
    const kept = preview.filter((_, i) => keep.has(i));
    const rest = preview.filter((_, i) => !keep.has(i));
    const parked = rest.filter((e) => !e.alreadyExists && !isNotWorking(results[accountKey(e)]));
    const wasChecking = accountCheck.summary.running || accountCheck.summary.testing > 0 || accountCheck.summary.counting > 0;
    accountCheck.stop();
    setTodo(addToTodo(parked));
    setParsed((prev) => (prev ? { ...prev, entries: kept } : prev));
    setRawText(kept.map(toLine).join('\n'));
    console.info(`[BulkAdd] batch of ${kept.length}; ${parked.length} saved to the to-do list; ${rest.length - parked.length} left out (already added or not working)`);
    // Carry on checking the batch where the check had got to.
    if (wasChecking) {
      const unchecked = kept.filter((e) => results[accountKey(e)]?.state !== 'done');
      if (unchecked.length) accountCheck.start(unchecked, { keep: true });
    }
  };

  // Load a batch from the to-do list into the box (replacing it) and parse it.
  const loadBatch = (host, n) => {
    const items = loadTodo();
    const sizes = new Map();
    items.forEach((i) => sizes.set(hostOf(i.server), (sizes.get(hostOf(i.server)) || 0) + 1));
    const pool = host
      ? items.filter((i) => hostOf(i.server) === host)
      : items.map((i, idx) => ({ i, idx })).sort((a, b) => sizes.get(hostOf(b.i.server)) - sizes.get(hostOf(a.i.server)) || a.idx - b.idx).map(({ i }) => i);
    const chosen = new Set(pool.slice(0, n).map(accountKey));
    const { taken, items: left } = takeFromTodo((i) => chosen.has(accountKey(i)));
    setTodo(left);
    handleReparse();
    const text = taken.map(toLine).join('\n');
    setRawText(text);
    console.info(`[BulkAdd] loaded ${taken.length} from the to-do list${host ? ` (${host})` : ''}; ${left.length} left`);
    handleParse(text);
  };

  const discardHost = (host) => {
    const { taken, items } = takeFromTodo((i) => hostOf(i.server) === host);
    console.info(`[BulkAdd] removed ${taken.length} accounts on ${host} from the to-do list`);
    setTodo(items);
  };

  return (
    <div className="mt-8 space-y-8">
      <TodoPanel items={todo} batchSize={batchSize} busy={todoBusy} onLoad={loadBatch} onDiscard={discardHost} />
      {phase === 'edit' && (
        <EditPanel
          rawText={rawText} setRawText={setRawText}
          defaultPortal={defaultPortal} setDefaultPortal={setDefaultPortal}
          parsed={parsed} hasPreview={hasPreview} parsing={parsing}
          showFormatExamples={showFormatExamples} setShowFormatExamples={setShowFormatExamples}
          handleReparse={handleReparse} handleParse={handleParse} handleParseAndCheck={handleParseAndCheck}
        />
      )}
      {phase === 'edit' && hasPreview && (
        <PreviewPanel
          preview={preview} parsed={parsed} accountCheck={accountCheck}
          checkingExisting={checkingExisting} passesFilters={passesFilters}
          sortMode={sortMode} setSortMode={setSortMode}
          minDays={minDays} setMinDays={setMinDays}
          minConns={minConns} setMinConns={setMinConns} hideFull={hideFull} setHideFull={setHideFull}
          setAllSelection={setAllSelection} toggleEntry={toggleEntry} handleRemove={handleRemove}
          handleRemoveExpired={handleRemoveExpired} handleRemoveNotWorking={handleRemoveNotWorking}
          handleSubmit={handleSubmit}
          unfinishedCount={accountCheck.summary.running ? 0 : unfinished.length} finishChecking={finishChecking}
          batchSize={batchSize} setBatchSize={setBatchSize} splitBatch={splitBatch}
        />
      )}
      {(phase === 'running' || phase === 'finished') && (
        <ProgressPanel
          entryStates={entryStates} phase={phase} now={now}
          doneCount={doneCount} failedCount={failedCount} activeCount={activeCount} waitingCount={waitingCount}
          progressFilter={progressFilter} setProgressFilter={setProgressFilter}
          collapsedHosts={collapsedHosts} expandedErrorGroups={expandedErrorGroups}
          toggleHost={toggleHost} toggleErrorGroup={toggleErrorGroup}
          handleCancelRemaining={handleCancelRemaining} handleRetryFailed={handleRetryFailed}
          handleReparse={handleReparse}
        />
      )}
    </div>
  );
};

export default BulkAddSources;
