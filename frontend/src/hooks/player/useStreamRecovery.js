import { useRef } from 'react';
import { getRecoveryLimits } from './recovery/recoveryLimits';
import { createStreamStatus } from './recovery/streamStatus';
import { createFullRecovery } from './recovery/fullRecovery';
import { createSoftRecovery } from './recovery/softRecovery';
import { createHealthCheck } from './recovery/healthCheck';

/**
 * All the recovery + health-check state and logic IPTVPlayer uses.
 *
 * Three escalating flavors of recovery live here:
 *
 *   1. **Soft recovery** — call unload()/load() on the existing mpegts
 *      player. Much cheaper than recreating the player; used when the
 *      stream stalls or ends but the underlying instance is still sane.
 *
 *   2. **Full recovery** (attemptRecovery) — progressive backoff of
 *      retries, then "fresh start" cycles where we tear down and
 *      re-init from scratch via `reinitialize()`. Gives up and calls
 *      onStreamDead once both pools are exhausted.
 *
 *   3. **Health check** — periodic interval that watches `currentTime`.
 *      If it doesn't advance within a freeze threshold, we force either
 *      soft recovery or a notifyStreamDead depending on how long we've
 *      been frozen and whether the resilient proxy is in play.
 *
 * The hook owns every recovery-related ref so nothing in IPTVPlayer
 * has to track them. It does NOT own video-element / player-instance
 * refs — those belong to the player lifecycle and are shared with the
 * mpegts initializer.
 *
 * Note on theatre mode: many paths rate-limit through
 * window.iptvRecoveryQueue so 4-6 simultaneous stream failures don't
 * melt the backend. In single view those checks are skipped.
 */
export default function useStreamRecovery({
  // config
  theatreMode,
  skipRecovery,
  shouldUseResilientProxy,
  playbackMethod,

  // services
  log,
  cleanupPlayer,
  reinitialize, // (method: string) => void — dispatches to the right initializePlayer
  getChannelId,

  // setters
  setError,
  setLoading,
  setRecoveryStatus,

  // lifecycle refs (owned by IPTVPlayer)
  videoElementRef,
  playerInstanceRef,
  currentChannelIdRef,
  lastPlayingTimeRef,
  lastKnownCurrentTimeRef,
  healthCheckIntervalRef,
  stallTimerRef,
  isInitializingRef,

  // callbacks
  onStreamDead,
  onStreamError
}) {
  // Recovery refs — all owned by the hook. Exposed back out so
  // cleanupPlayer and the mpegts initializer can read/reset them.
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef(null);
  const lastErrorTimeRef = useRef(0);
  const freshStartCountRef = useRef(0);
  const isRecoveringRef = useRef(false);
  const recoveryTimeoutRef = useRef(null);
  const hasCalledOnStreamDeadRef = useRef(false);
  const totalRecoveryAttemptsRef = useRef(0);
  const recoveryTimestampsRef = useRef([]);
  const streamUnstableRef = useRef(false);
  const softRecoveryCountRef = useRef(0);
  // Total count of distinct upstream connection failures this session.
  // Surfaced in the recovery banner so the user sees "3 attempts
  // failed — retrying" instead of a generic "buffering" indicator
  // that's been spinning for a minute. Reset on first successful
  // playback (the existing 'playing' handler clears this along with
  // the other counters).
  const failureCountRef = useRef(0);

  // The running player keeps the recovery functions it started with, and the auto-test ends while it plays.
  const skipRecoveryRef = useRef(skipRecovery);
  skipRecoveryRef.current = skipRecovery;

  // Rebuilt every render, like the functions made from it, so they always
  // close over the current props. Anything that must survive a render is a ref.
  const ctx = {
    theatreMode,
    skipRecoveryRef,
    shouldUseResilientProxy,
    playbackMethod,
    log,
    cleanupPlayer,
    reinitialize,
    getChannelId,
    setError,
    setLoading,
    setRecoveryStatus,
    videoElementRef,
    playerInstanceRef,
    currentChannelIdRef,
    lastPlayingTimeRef,
    lastKnownCurrentTimeRef,
    healthCheckIntervalRef,
    isInitializingRef,
    onStreamDead,
    onStreamError,
    retryCountRef,
    retryTimerRef,
    lastErrorTimeRef,
    freshStartCountRef,
    isRecoveringRef,
    recoveryTimeoutRef,
    hasCalledOnStreamDeadRef,
    totalRecoveryAttemptsRef,
    recoveryTimestampsRef,
    streamUnstableRef,
    softRecoveryCountRef,
    ...getRecoveryLimits({ theatreMode, shouldUseResilientProxy })
  };
  const status = createStreamStatus(ctx);
  const { clearRecoveryState, notifyStreamDead, isStreamChronicallyUnstable } = status;
  const { attemptRecovery } = createFullRecovery({ ...ctx, ...status });
  const { attemptSoftRecovery } = createSoftRecovery({ ...ctx, ...status, attemptRecovery });
  const { startHealthCheck } = createHealthCheck({ ...ctx, ...status, attemptSoftRecovery });

  return {
    // functions
    attemptRecovery,
    attemptSoftRecovery,
    clearRecoveryState,
    startHealthCheck,
    notifyStreamDead,
    isStreamChronicallyUnstable,

    // refs (exposed so cleanupPlayer + initializers can touch them)
    retryCountRef,
    retryTimerRef,
    lastErrorTimeRef,
    freshStartCountRef,
    isRecoveringRef,
    recoveryTimeoutRef,
    hasCalledOnStreamDeadRef,
    totalRecoveryAttemptsRef,
    recoveryTimestampsRef,
    streamUnstableRef,
    softRecoveryCountRef,
    failureCountRef
  };
}
