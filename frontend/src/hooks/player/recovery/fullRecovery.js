import { checkGlobalRecoveryLimits } from '../../../utils/player/globalRecoveryQueue';

/**
 * Full recovery: tear the player down and build it again, with growing delays,
 * then a few fresh starts, then give up.
 */
export function createFullRecovery({
  theatreMode,
  skipRecoveryRef,
  playbackMethod,
  log,
  cleanupPlayer,
  reinitialize,
  getChannelId,
  setError,
  setLoading,
  setRecoveryStatus,
  currentChannelIdRef,
  isInitializingRef,
  onStreamError,
  retryCountRef,
  retryTimerRef,
  lastErrorTimeRef,
  freshStartCountRef,
  isRecoveringRef,
  recoveryTimeoutRef,
  totalRecoveryAttemptsRef,
  recoveryTimestampsRef,
  streamUnstableRef,
  softRecoveryCountRef,
  MAX_TOTAL_RECOVERY_ATTEMPTS,
  clearRecoveryState,
  notifyStreamDead,
  isStreamChronicallyUnstable
}) {
  const attemptRecovery = (errorContext = '') => {
    if (skipRecoveryRef.current) {
      log('info', 'Skip recovery enabled (auto-test mode) - not retrying');
      setError('Stream failed');
      if (onStreamError) onStreamError();
      return;
    }

    if (theatreMode && window.iptvRecoveryQueue.globalPaused) {
      log('info', 'Global recovery paused - too many failures across all streams');
      setError('Multiple streams failing. Please wait or refresh the page.');
      notifyStreamDead();
      return;
    }

    if (streamUnstableRef.current) {
      log('info', 'Stream marked as unstable, not attempting recovery');
      notifyStreamDead();
      return;
    }

    if (isStreamChronicallyUnstable()) {
      setError('Stream is unstable. Try "Find Alternative" or refresh the page.');
      isRecoveringRef.current = false;
      notifyStreamDead();
      return;
    }

    if (theatreMode && !checkGlobalRecoveryLimits(log)) {
      setError('Too many stream failures. Please wait or refresh the page.');
      isRecoveringRef.current = false;
      notifyStreamDead();
      return;
    }

    totalRecoveryAttemptsRef.current++;
    if (totalRecoveryAttemptsRef.current > MAX_TOTAL_RECOVERY_ATTEMPTS) {
      log('error', `Maximum total recovery attempts (${MAX_TOTAL_RECOVERY_ATTEMPTS}) exceeded - giving up`);
      setError('Stream unavailable after multiple recovery attempts. Please refresh the page.');
      isRecoveringRef.current = false;
      notifyStreamDead();
      return;
    }

    if (isRecoveringRef.current) {
      log('info', 'Recovery already in progress, skipping duplicate attempt');
      return;
    }

    if (getChannelId() !== currentChannelIdRef.current) {
      log('info', 'Channel changed, skipping recovery');
      return;
    }

    const now = Date.now();
    const timeSinceLastError = now - lastErrorTimeRef.current;

    // After 30s of steady playback, treat this as a fresh incident —
    // reset all counters so the next error gets the full retry budget.
    if (timeSinceLastError > 30000) {
      retryCountRef.current = 0;
      freshStartCountRef.current = 0;
      totalRecoveryAttemptsRef.current = 0;
      softRecoveryCountRef.current = 0;
      recoveryTimestampsRef.current = [];
      streamUnstableRef.current = false;
      log('info', 'Resetting retry counters after successful playback period');
    }

    isRecoveringRef.current = true;
    lastErrorTimeRef.current = now;

    // Multi-view rate limiting prevents stack overflow from recursive
    // recovery calls and keeps the kernel's socket buffers from being
    // exhausted by churn when 4-6 streams fail together.
    if (theatreMode) {
      const queue = window.iptvRecoveryQueue;
      const timeSinceLastGlobalRecovery = now - queue.lastRecoveryTime;

      if (
        timeSinceLastGlobalRecovery < 500 ||
        queue.activeRecoveries >= queue.maxConcurrentRecoveries
      ) {
        if (queue.pendingRecoveries.length >= queue.maxPendingRecoveries) {
          log('warn', 'Too many pending recoveries, dropping this attempt');
          isRecoveringRef.current = false;
          return;
        }
        const delayMs = Math.max(500 - timeSinceLastGlobalRecovery, 0) + Math.random() * 500;
        isRecoveringRef.current = false;
        const recoveryTimer = setTimeout(() => {
          const idx = queue.pendingRecoveries.indexOf(recoveryTimer);
          if (idx > -1) queue.pendingRecoveries.splice(idx, 1);
          attemptRecovery(errorContext);
        }, delayMs);
        queue.pendingRecoveries.push(recoveryTimer);
        return;
      }
      queue.lastRecoveryTime = now;
      queue.activeRecoveries++;
    }

    const MAX_RETRIES = 6;
    const MAX_FRESH_STARTS = 3;
    const retryCount = retryCountRef.current;

    if (retryCount < MAX_RETRIES) {
      // Slower cadence in multi-view (1/2/3/5/8/10s) vs single
      // (0.5/1/2/3/5/8s). The extra delay matters when 6 streams are
      // all hammering the backend at once.
      const delays = theatreMode
        ? [1000, 2000, 3000, 5000, 8000, 10000]
        : [500, 1000, 2000, 3000, 5000, 8000];
      const retryDelay = delays[Math.min(retryCount, delays.length - 1)];

      retryCountRef.current++;
      const attemptNum = retryCount + 1;

      setRecoveryStatus(`Reconnecting (${attemptNum}/${MAX_RETRIES})...`);
      setLoading(false);

      retryTimerRef.current = setTimeout(() => {
        if (getChannelId() !== currentChannelIdRef.current) {
          clearRecoveryState();
          setRecoveryStatus(null);
          return;
        }

        cleanupPlayer();

        // We do NOT clear isRecoveringRef here — let the `playing`
        // event clear it when the stream actually starts. A safety
        // timeout below catches the case where the player silently
        // never starts.
        if (recoveryTimeoutRef.current) {
          clearTimeout(recoveryTimeoutRef.current);
        }

        const recoveryTimeout = theatreMode ? 15000 : 10000;
        recoveryTimeoutRef.current = setTimeout(() => {
          if (isRecoveringRef.current) {
            log('warn', 'Recovery timeout - player did not start within timeout');
            clearRecoveryState();
            if (
              retryCountRef.current < MAX_RETRIES ||
              freshStartCountRef.current < MAX_FRESH_STARTS
            ) {
              attemptRecovery('Recovery timeout - player did not start');
            } else {
              log('error', 'Recovery timeout and all retries exhausted');
              setError('Stream unavailable. Please try another channel or refresh the page.');
              notifyStreamDead('timeout_exhausted');
            }
          }
        }, recoveryTimeout);

        reinitialize(playbackMethod);
      }, retryDelay);
    } else if (freshStartCountRef.current < MAX_FRESH_STARTS) {
      freshStartCountRef.current++;
      const freshStartNum = freshStartCountRef.current;

      log('info', `Max retries exceeded. Attempting fresh start (${freshStartNum}/${MAX_FRESH_STARTS})...`);
      setRecoveryStatus(`Fresh restart (${freshStartNum}/${MAX_FRESH_STARTS})...`);
      setLoading(false);

      retryCountRef.current = 0;
      const freshStartDelay = 5000;

      retryTimerRef.current = setTimeout(() => {
        if (getChannelId() !== currentChannelIdRef.current) {
          log('info', 'Channel changed during fresh start delay, aborting');
          clearRecoveryState();
          setRecoveryStatus(null);
          return;
        }

        log('info', `Executing fresh start ${freshStartNum}`);
        setRecoveryStatus(`Fresh restart (${freshStartNum}/${MAX_FRESH_STARTS})...`);

        cleanupPlayer();
        isInitializingRef.current = false;

        if (recoveryTimeoutRef.current) {
          clearTimeout(recoveryTimeoutRef.current);
        }

        const freshStartTimeout = theatreMode ? 20000 : 15000;
        recoveryTimeoutRef.current = setTimeout(() => {
          if (isRecoveringRef.current) {
            log('warn', 'Fresh start timeout - player did not start');
            clearRecoveryState();
            if (freshStartCountRef.current < MAX_FRESH_STARTS) {
              attemptRecovery('Fresh start timeout - player did not start');
            } else {
              log('error', 'Fresh start timeout and all fresh starts exhausted');
              setError('Stream unavailable. Please try another channel or refresh the page.');
              notifyStreamDead('fresh_start_exhausted');
            }
          }
        }, freshStartTimeout);

        reinitialize(playbackMethod);
      }, freshStartDelay);
    } else {
      log('error', `Stream failed after ${MAX_RETRIES} retries and ${MAX_FRESH_STARTS} fresh starts`);
      setError('Stream unavailable. Please try another channel or refresh the page.');
      clearRecoveryState(true);
      notifyStreamDead();
    }
  };

  return { attemptRecovery };
}
