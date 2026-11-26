import React, { useEffect, useState } from 'react';
import iptvSourcesService from '../../../services/iptvSourcesService';
import { getAccountLabel } from '../utils';
import {
  startTestRun, recordTestResult, finishTestRun, abortTestRun, setTestCancelHandler, getTestRun, markTestStarted, clearTestResult, setTestResumeHandler, openTestDrawer,
} from '../../../services/testRunStore';

// Same worker-pool shape and concurrency DomainSection uses for its per-host
// Test all, so a bucket-wide run doesn't hit providers any harder than the
// per-host button the user already has.
const MAX_TEST_CONCURRENT = 2;

// Stream tests: one source (row button) or every source the active tab shows,
// mirrored into the app-wide test run store so the drawer can follow it.
export function useStreamTests({
  sources,
  visibleSources,
  activeTab,
  bucketOf,
  setTestResult,
  setPendingTestResult,
  removeTestResults,
  setNotification,
  setDiagnosticsModal,
}) {
  // Ref rather than state: handleTestStreams reads this from inside async
  // callbacks that closed over an earlier render, where the state value would
  // still be false and the toasts would fire anyway.
  const bulkTestingRef = React.useRef(false);
  const bulkCancelRef = React.useRef(false);
  // One tooling message per run, not one per source.
  const toolingWarnedRef = React.useRef(false);
  const testAbortRef = React.useRef(null);
  const [bulkTesting, setBulkTesting] = useState(false);

  const cancelBulkTest = () => { bulkCancelRef.current = true; };

  // `explicitTargets` lets a resumed run re-test only what a reload interrupted,
  // while a normal click tests whatever the active tab is showing.
  const handleTestVisible = async (explicitTargets = null, scopeLabel = null) => {
    const targets = explicitTargets && explicitTargets.length
      ? explicitTargets
      : [...visibleSources];
    // The ref as well as the state: the drawer's Resume calls in from outside a
    // render, where the state could be stale, and must not start a second run.
    if (bulkTesting || bulkTestingRef.current || targets.length === 0) return;
    bulkTestingRef.current = true;   // silences the per-source toasts
    bulkCancelRef.current = false;
    toolingWarnedRef.current = false;
    setBulkTesting(true);
    removeTestResults(targets.map((s) => s.id));

    // Hand the run to the app-wide store: the drawer renders it, and Stop in
    // the drawer calls back into this loop's cancel flag.
    const bucketBefore = new Map(targets.map((s) => [s.id, bucketOf(s)]));
    // Abort in-flight requests too, not just the queue — otherwise Stop waits
    // out the current source (up to ~35s) and reads as a dead button.
    const ac = new AbortController();
    testAbortRef.current = ac;
    setTestCancelHandler(() => {
      bulkCancelRef.current = true;
      try { ac.abort(); } catch (e) { /* already aborted */ }
    });
    startTestRun({
      scope: scopeLabel || activeTab,
      sources: targets.map((s) => ({
        id: s.id,
        // Same label the table rows show (MAC / username), so a row in the
        // drawer is recognisable as the row on the page. The bare host was
        // redundant with the line underneath it.
        label: getAccountLabel(s) || s.nickname || s.name || '—',
        host: (s.url || '').replace(/^https?:\/\//, '').split('/')[0] || '—',
      })),
    });

    const queue = [...targets];
    const workers = Array.from({ length: Math.min(MAX_TEST_CONCURRENT, queue.length) }, async () => {
      while (queue.length > 0) {
        if (bulkCancelRef.current) return;
        const next = queue.shift();
        if (!next) continue;
        markTestStarted(next.id);
        try { await handleTestStreams(next.id, ac.signal); } catch (e) { /* the row's chip carries the failure */ }
      }
    });
    await Promise.all(workers);

    bulkTestingRef.current = false;
    setBulkTesting(false);
    setTestCancelHandler(null);
    testAbortRef.current = null;

    // "Moved to Working" is the outcome the user is actually after, so count it
    // rather than leaving them to diff two tab numbers. Read the verdicts back
    // from the store: React state for testResults may not have flushed yet.
    const finalResults = getTestRun().results || {};
    // Break it down: "1 moved to Working" next to "Passed 0" reads like a bug.
    // It was the partial that moved — say so.
    const movedToWorking = targets.reduce((acc, src) => {
      const was = bucketBefore.get(src.id);
      const st = finalResults[src.id]?.status;
      if (was !== 'failing') return acc;
      if (st === 'passed') acc.passed += 1;
      else if (st === 'partial') acc.partial += 1;
      return acc;
    }, { passed: 0, partial: 0 });
    finishTestRun({ cancelled: bulkCancelRef.current, movedToWorking });
  };

  // Latest sources without re-registering the handler: the effect below must
  // run ONCE. With no dependency array its cleanup nulled the handler on every
  // render, and the drawer — a sibling component — could read
  // canResumeTestRun() during that gap and decide there was nothing to resume.
  const sourcesRef = React.useRef(sources);
  useEffect(() => { sourcesRef.current = sources; }, [sources]);
  // The latest handleTestVisible too: the handler below is registered once, and
  // calling the first render's copy tested with that render's (empty) sources,
  // so rows were named "Source" (2026-11-25 review).
  const handleTestVisibleRef = React.useRef(handleTestVisible);
  handleTestVisibleRef.current = handleTestVisible;

  // Offered by the drawer after a reload or a Stop left sources untested.
  // Re-tests only those; everything already collected stands.
  useEffect(() => {
    setTestResumeHandler((pendingIds) => {
      const byId = new Map(sourcesRef.current.map((s) => [s.id, s]));
      const targets = pendingIds.map((id) => byId.get(id)).filter(Boolean);
      if (targets.length) {
        openTestDrawer();
        handleTestVisibleRef.current(targets, getTestRun().scope || 'resumed');
      }
    });
    return () => setTestResumeHandler(null);
  }, []);

  // Set of source IDs with an in-flight manual stream test. Lets us:
  //   - keep multi-row manual testing genuinely concurrent (no global lock),
  //   - suppress the auto-opened diagnostics modal when more than one
  //     test is running so finishing tests don't fight over the modal,
  //   - prefix toast notifications with the source name so the user knows
  //     which row a status message belongs to even when several finish
  //     near the same time.
  const inflightTestsRef = React.useRef(new Set());

  // ffprobe's stderr often quotes the full stream URL, which for Xtream is
  // http://host/live/<username>/<password>/<id>.ts — so surfacing it verbatim
  // puts credentials on screen (and into any screenshot of this panel). Keep
  // the host, drop the rest.
  const sanitizeStreamError = (msg) => {
    if (!msg) return null;
    return String(msg)
      .replace(/https?:\/\/[^\s"']+/g, (u) => {
        try { return new URL(u).host; } catch (e) { return '[stream url]'; }
      })
      .slice(0, 160);
  };

  const handleTestStreams = async (sourceId, signal) => {
    const source = sources.find(s => s.id === sourceId);
    const sourceName = source?.nickname || source?.name || 'Source';

    // Track this run before it begins so a near-simultaneous second
    // click sees inflightCount > 1 and skips the auto-modal.
    inflightTestsRef.current.add(sourceId);
    const wasSolo = inflightTestsRef.current.size === 1;

    if (!bulkTestingRef.current) setNotification({
      type: 'info',
      message: `Testing streams for ${sourceName}...`
    });

    // Mark the row as "testing" so the STREAMS chip shows a pending
    // state (same persistence the bulk Test-All path uses). Without
    // this the row stayed visually blank during the test AND ended up
    // with no chip even after success — the diagnostics modal was the
    // only feedback.
    setPendingTestResult(sourceId, { status: 'testing' });

    // Same classifier the bulk Test-All path uses so the chip render
    // matches across both flows.
    const classify = (diag) => {
      const passed = diag?.passed ?? 0;
      const tested = diag?.tested ?? 0;
      if (!tested) return 'error';
      if (passed === tested) return 'passed';
      if (passed === 0) return 'failed';
      return 'partial';
    };

    try {
      const result = await iptvSourcesService.testStreams(sourceId, { signal });

      if (result.success && result.diagnostics) {
        const diag = result.diagnostics;
        // Mirror the verdict into the app-wide run store so the drawer can
        // show it from any route.
        recordTestResult(sourceId, {
          status: classify(diag),
          passed: diag?.passed ?? 0,
          tested: diag?.tested ?? 0,
          resolution: (diag?.results || []).find((r) => r.resolution)?.resolution || null,
          error: sanitizeStreamError((diag?.results || []).find((r) => r.error)?.error) || null,
        });
        setTestResult(sourceId, {
          status: classify(diag),
          passed: diag.passed ?? 0,
          tested: diag.tested ?? 0,
          // Sanitised: ffprobe quotes the stream URL, which carries credentials.
          error: sanitizeStreamError((diag?.results || []).find((r) => r.error)?.error) || null,
          diagnostics: diag,
        });

        // Only auto-open the diagnostics modal when this was the sole
        // test in flight at the time we started AND nothing else has
        // queued up while we were waiting. With multiple manual tests
        // running, the modal would otherwise flap to whichever finishes
        // last — the per-row chip is a better persistent indicator the
        // user can click after the fact.
        const stillSolo = wasSolo && inflightTestsRef.current.size === 1;
        // Accounts are often named after their server URL; say its host.
        const who = /^[a-z]+:\/\//i.test(sourceName || '') ? String(sourceName).replace(/^[a-z]+:\/\/([^/:]+).*$/i, '$1') : sourceName;
        const message = `${who} · ${diag.passed} of ${diag.tested} streams play`;
        if (!bulkTestingRef.current) setNotification({
          type: diag.overallStatus === 'failing' ? 'warning' : diag.overallStatus === 'healthy' ? 'success' : 'info',
          message,
          action: {
            label: 'View Details',
            onClick: () => {
              setDiagnosticsModal({
                isOpen: true,
                diagnostics: diag,
                sourceName
              });
            }
          }
        });
        setTimeout(() => setNotification(null), 8000);

        if (stillSolo) {
          setDiagnosticsModal({
            isOpen: true,
            diagnostics: diag,
            sourceName
          });
        }
      } else {
        // API returned success=false. Persist the failure so the row's
        // chip shows the error state (not an indefinite spinner).
        setTestResult(sourceId, {
          status: 'error',
          error: sanitizeStreamError(result?.error) || 'Test failed',
        });
      }
    } catch (err) {
      // Stop was pressed. Not a failure — leave no verdict behind.
      if (err?.cancelled) {
        removeTestResults([sourceId]);
        clearTestResult(sourceId); // drop the spinner; this one never finished
        return;
      }
      // 503 + toolingUnavailable means OUR prober is broken, not the stream.
      // Recording a failure here would mark healthy sources as dead — and with
      // bucket-wide delete one button away, that is how good accounts get
      // removed over a local Homebrew problem. Clear the pending chip, stop the
      // run (every other source would fail identically) and say it once.
      if (err?.response?.status === 503 && err?.response?.data?.toolingUnavailable) {
        removeTestResults([sourceId]);
        bulkCancelRef.current = true;
        abortTestRun(err.response.data.error);
        if (!toolingWarnedRef.current) {
          toolingWarnedRef.current = true;
          setNotification({
            type: 'error',
            message: `${err.response.data.error} ${err.response.data.hint || ''}`.trim()
          });
        }
        return;
      }
      console.error('Error testing streams:', err);
      const errorMsg = err.response?.data?.error || err?.message || 'Failed to test streams';
      recordTestResult(sourceId, { status: 'failed', passed: 0, tested: 0, error: sanitizeStreamError(errorMsg) });
      setTestResult(sourceId, { status: 'error', error: sanitizeStreamError(errorMsg) });
      if (!bulkTestingRef.current) setNotification({
        type: 'error',
        message: `${sourceName}: ${errorMsg}`
      });
      setTimeout(() => setNotification(null), 5000);
    } finally {
      inflightTestsRef.current.delete(sourceId);
    }
  };

  return { bulkTesting, cancelBulkTest, handleTestVisible, handleTestStreams };
}

export default useStreamTests;
