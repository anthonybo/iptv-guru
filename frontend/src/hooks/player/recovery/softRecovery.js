import { checkGlobalRecoveryLimits } from '../../../utils/player/globalRecoveryQueue';

/**
 * Soft recovery: unload and load the same player. Falls back to full recovery.
 */
export function createSoftRecovery({
  theatreMode,
  skipRecoveryRef,
  log,
  getChannelId,
  setError,
  setRecoveryStatus,
  playerInstanceRef,
  currentChannelIdRef,
  onStreamError,
  isRecoveringRef,
  recoveryTimeoutRef,
  streamUnstableRef,
  softRecoveryCountRef,
  MAX_SOFT_RECOVERIES,
  clearRecoveryState,
  notifyStreamDead,
  isStreamChronicallyUnstable,
  attemptRecovery
}) {
  const attemptSoftRecovery = (errorContext = '') => {
    if (skipRecoveryRef.current) {
      log('info', 'Skip recovery enabled (auto-test mode) - not attempting soft recovery');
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
      log('info', 'Stream marked as unstable, not attempting soft recovery');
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

    // Without a live player instance we can't unload/load — escalate
    // straight to full recovery.
    if (!playerInstanceRef.current) {
      log('info', 'No player instance for soft recovery, falling back to full recovery');
      attemptRecovery(errorContext);
      return;
    }

    if (getChannelId() !== currentChannelIdRef.current) {
      log('info', 'Channel changed, skipping soft recovery');
      return;
    }

    if (isRecoveringRef.current) {
      log('info', 'Recovery already in progress, skipping soft recovery');
      return;
    }

    softRecoveryCountRef.current++;
    if (softRecoveryCountRef.current > MAX_SOFT_RECOVERIES) {
      log('info', `Soft recovery limit (${MAX_SOFT_RECOVERIES}) reached, falling back to full recovery`);
      softRecoveryCountRef.current = 0;
      attemptRecovery(errorContext);
      return;
    }

    log('info', `Attempting soft recovery (${softRecoveryCountRef.current}/${MAX_SOFT_RECOVERIES}): ${errorContext}`);
    isRecoveringRef.current = true;
    setRecoveryStatus(`Reconnecting (soft ${softRecoveryCountRef.current}/${MAX_SOFT_RECOVERIES})...`);

    if (theatreMode) {
      const queue = window.iptvRecoveryQueue;
      const now = Date.now();
      const timeSinceLastGlobalRecovery = now - queue.lastRecoveryTime;

      if (
        timeSinceLastGlobalRecovery < 500 ||
        queue.activeRecoveries >= queue.maxConcurrentRecoveries
      ) {
        if (queue.pendingRecoveries.length >= queue.maxPendingRecoveries) {
          log('warn', 'Too many pending recoveries, dropping soft recovery attempt');
          isRecoveringRef.current = false;
          return;
        }
        const delayMs = Math.max(500 - timeSinceLastGlobalRecovery, 0) + Math.random() * 500;
        isRecoveringRef.current = false;
        const recoveryTimer = setTimeout(() => {
          const idx = queue.pendingRecoveries.indexOf(recoveryTimer);
          if (idx > -1) queue.pendingRecoveries.splice(idx, 1);
          attemptSoftRecovery(errorContext);
        }, delayMs);
        queue.pendingRecoveries.push(recoveryTimer);
        return;
      }
      queue.lastRecoveryTime = now;
      queue.activeRecoveries++;
    }

    try {
      const player = playerInstanceRef.current;

      log('info', 'Soft recovery: unloading stream');
      player.unload();

      const reloadDelay = theatreMode ? 1000 : 500;

      setTimeout(() => {
        if (getChannelId() !== currentChannelIdRef.current) {
          log('info', 'Channel changed during soft recovery, aborting');
          clearRecoveryState();
          setRecoveryStatus(null);
          return;
        }

        if (!playerInstanceRef.current) {
          log('info', 'Player destroyed during soft recovery, falling back to full recovery');
          clearRecoveryState();
          attemptRecovery(errorContext);
          return;
        }

        log('info', 'Soft recovery: reloading stream');
        player.load();

        player.play().catch(() => {
          // Autoplay blocked — expected, the user can click to play.
        });

        const softRecoveryTimeout = theatreMode ? 10000 : 8000;
        const timeoutId = setTimeout(() => {
          if (isRecoveringRef.current) {
            log('warn', 'Soft recovery timeout - stream did not start');
            clearRecoveryState();
            if (softRecoveryCountRef.current < MAX_SOFT_RECOVERIES) {
              attemptSoftRecovery('Soft recovery timeout');
            } else {
              softRecoveryCountRef.current = 0;
              attemptRecovery('Soft recovery failed');
            }
          }
        }, softRecoveryTimeout);

        recoveryTimeoutRef.current = timeoutId;
      }, reloadDelay);
    } catch (e) {
      log('error', 'Soft recovery failed with exception', { error: e.message });
      clearRecoveryState();
      softRecoveryCountRef.current = 0;
      attemptRecovery(errorContext + ' (soft recovery exception)');
    }
  };

  return { attemptSoftRecovery };
}
