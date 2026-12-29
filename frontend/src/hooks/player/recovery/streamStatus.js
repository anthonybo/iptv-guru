/**
 * The verdicts shared by every kind of recovery: free the slot, tell the parent
 * the stream is dead (once), and spot a stream that keeps failing.
 */
export function createStreamStatus({
  theatreMode,
  log,
  setRecoveryStatus,
  onStreamDead,
  isRecoveringRef,
  hasCalledOnStreamDeadRef,
  recoveryTimestampsRef,
  streamUnstableRef,
  RECOVERY_WINDOW_MS,
  MAX_RECOVERIES_IN_WINDOW
}) {
  const clearRecoveryState = (decrementActive = false) => {
    if (theatreMode && (isRecoveringRef.current || decrementActive)) {
      if (window.iptvRecoveryQueue.activeRecoveries > 0) {
        window.iptvRecoveryQueue.activeRecoveries--;
      }
    }
    isRecoveringRef.current = false;
  };

  const notifyStreamDead = (reason = '') => {
    if (hasCalledOnStreamDeadRef.current) {
      log('info', `Skipping duplicate onStreamDead call (reason: ${reason})`);
      return;
    }
    // Clear any stale "Reconnecting (soft N/N)..." banner so the UI
    // doesn't show two conflicting recovery states at once.
    setRecoveryStatus(null);
    if (onStreamDead) {
      hasCalledOnStreamDeadRef.current = true;
      log('info', `Notifying parent: stream dead (reason: ${reason})`);
      onStreamDead(reason);
    }
  };

  const isStreamChronicallyUnstable = () => {
    const now = Date.now();
    recoveryTimestampsRef.current = recoveryTimestampsRef.current.filter(
      (ts) => now - ts < RECOVERY_WINDOW_MS
    );
    recoveryTimestampsRef.current.push(now);

    if (recoveryTimestampsRef.current.length > MAX_RECOVERIES_IN_WINDOW) {
      log(
        'error',
        `Stream is chronically unstable: ${recoveryTimestampsRef.current.length} recoveries in ${RECOVERY_WINDOW_MS / 1000}s`
      );
      streamUnstableRef.current = true;
      return true;
    }
    return false;
  };

  return { clearRecoveryState, notifyStreamDead, isStreamChronicallyUnstable };
}
