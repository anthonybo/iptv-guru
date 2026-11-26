import React, { useEffect, useMemo, useRef, useState } from 'react';
import { parseBulkSources } from '../utils/bulkSourceParser';
import iptvSourcesService from '../services/iptvSourcesService';
import {
  accountKey, isExpired, isNotWorking, isWorking, meetsConnections, meetsMinDays, useAccountCheck,
} from '../hooks/useAccountCheck';
import { MAX_CONCURRENT, matchExisting } from './BulkAdd/bulkAddHelpers';
import { useBulkLoadQueue } from './BulkAdd/useBulkLoadQueue';
import EditPanel from './BulkAdd/EditPanel';
import PreviewPanel from './BulkAdd/PreviewPanel';
import ProgressPanel from './BulkAdd/ProgressPanel';

const BulkAddSources = ({ onSourceCompleted, onAllDone, onBulkProgressChange, incomingText, onIncomingTextUsed }) => {
  const [rawText, setRawText] = useState('');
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
  const [defaultPortal, setDefaultPortal] = useState('');
  const [parsed, setParsed] = useState(null);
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
  const [sortMode, setSortMode] = useState('pasted');
  const [minDays, setMinDays] = useState(0);
  // Max-connection values the user ticked; empty = show every account.
  const [connFilter, setConnFilter] = useState(() => new Set());
  // Accounts hidden by the expiry slider or the connection boxes are not added.
  const passesFilters = (entry) => {
    const r = accountCheck.results[accountKey(entry)];
    return meetsMinDays(r, minDays) && meetsConnections(r, connFilter);
  };
  const toggleConn = (value) => setConnFilter((prev) => {
    const next = new Set(prev);
    if (next.has(value)) next.delete(value); else next.add(value);
    return next;
  });

  const handleParse = () => {
    accountCheck.clear();
    setMinDays(0);
    setConnFilter(new Set());
    setParsing(true);
    // Phase 1: synchronous regex parse. Renders immediately — no waiting on
    // the existing-sources HTTP call (which can queue behind backend DB work
    // during a bulk load and make Parse feel stuck).
    const result = parseBulkSources(rawText, { defaultPortal });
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

    // Phase 2: background existing-source check. When it lands, merge the
    // alreadyExists / existingSource flags and flip selected off for dupes —
    // unless a newer parse has started in the meantime.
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

  return (
    <div className="mt-8 space-y-8">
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
          connFilter={connFilter} setConnFilter={setConnFilter} toggleConn={toggleConn}
          setAllSelection={setAllSelection} toggleEntry={toggleEntry} handleRemove={handleRemove}
          handleRemoveExpired={handleRemoveExpired} handleRemoveNotWorking={handleRemoveNotWorking}
          handleSubmit={handleSubmit}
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
