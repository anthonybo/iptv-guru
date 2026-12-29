/**
 * Health check: watches the playhead every few seconds and decides between a
 * nudge, a soft recovery and calling the stream dead.
 */
export function createHealthCheck({
  theatreMode,
  shouldUseResilientProxy,
  log,
  cleanupPlayer,
  getChannelId,
  setError,
  setRecoveryStatus,
  videoElementRef,
  currentChannelIdRef,
  lastPlayingTimeRef,
  lastKnownCurrentTimeRef,
  healthCheckIntervalRef,
  isRecoveringRef,
  recoveryTimeoutRef,
  streamUnstableRef,
  MAX_STALE_TIME_MS,
  NUDGE_FREEZE_THRESHOLD_MS,
  NUDGE_AMOUNT_S,
  MAX_NUDGES_PER_FREEZE,
  notifyStreamDead,
  attemptSoftRecovery
}) {
  const startHealthCheck = () => {
    if (healthCheckIntervalRef.current) {
      clearInterval(healthCheckIntervalRef.current);
    }

    // Theatre mode: tightened from 10s to 5s, then 5s to 3s after
    // user reports of slow recovery. Faster detection means earlier
    // escalation to refresh, which is the only thing that fixes a
    // dead backend pipe.
    const checkInterval = theatreMode ? 3000 : 3000;
    const freezeThreshold = theatreMode ? 8000 : checkInterval * 3;
    // Nudge counter resets every time currentTime advances; tracked in
    // this closure so it stays scoped to the current health-check run.
    let nudgesThisFreeze = 0;
    // Timestamp of the first health-check tick that observed a frozen
    // playhead in the CURRENT freeze episode. Used purely for log
    // timestamps so we can correlate the timeline of recovery
    // decisions when debugging.
    let freezeStartedAt = 0;
    // Track previous tick time so we can detect timer throttling
    // (Chrome throttles background-tab timers to 1Hz after 5min idle
    // and 1/min after 30min). If we see >2× the expected interval
    // between ticks, log it — this distinguishes "stream actually
    // froze for N seconds" from "timer was paused for N seconds".
    let lastTickAt = 0;

    healthCheckIntervalRef.current = setInterval(() => {
      // Tick-interval anomaly detection. setInterval is supposed to
      // fire every `checkInterval` ms; if the gap is >2× expected,
      // the browser throttled us (almost always: tab in background).
      // Log it so we can distinguish "stream genuinely froze" from
      // "we just couldn't observe it".
      const tickNow = Date.now();
      if (lastTickAt > 0) {
        const gap = tickNow - lastTickAt;
        if (gap > checkInterval * 2) {
          log(
            'warn',
            `[health] tick gap ${gap}ms (expected ~${checkInterval}ms) — likely tab-background throttling`
          );
        }
      }
      lastTickAt = tickNow;

      const videoEl = videoElementRef.current;
      if (!videoEl) return;
      if (videoEl.paused) return;

      if (videoEl.ended) {
        log('error', 'Video in ended state - live stream should never end', {
          useResilientProxy: shouldUseResilientProxy
        });
        clearInterval(healthCheckIntervalRef.current);
        healthCheckIntervalRef.current = null;

        if (shouldUseResilientProxy) {
          setError('Stream ended. Finding alternative...');
          notifyStreamDead('ended');
          return;
        }

        attemptSoftRecovery('Stream ended (health check)');
        return;
      }

      if (getChannelId() !== currentChannelIdRef.current) {
        clearInterval(healthCheckIntervalRef.current);
        healthCheckIntervalRef.current = null;
        return;
      }

      const currentTime = videoEl.currentTime;
      const lastKnownTime = lastKnownCurrentTimeRef.current;

      // If currentTime hasn't moved, measure how long we've been frozen
      // and escalate based on that. Also catches the "stuck at 0"
      // case where the stream never started in the first place.
      if (currentTime === lastKnownTime) {
        const timeSinceLastPlaying = Date.now() - lastPlayingTimeRef.current;
        if (freezeStartedAt === 0) {
          freezeStartedAt = Date.now();
          log(
            'info',
            `[health] freeze begins at currentTime=${currentTime.toFixed(2)}s (since-last-playing=${timeSinceLastPlaying}ms)`
          );
        }

        // Compute "future buffer" — how much playable data sits AHEAD
        // of the current playhead. When this is 0, the MSE buffer is
        // drained and the freeze is caused by the network/backend
        // stopping, NOT by an MSE underrun. Playhead nudges can't
        // help in that case — seeking into nothing keeps you frozen
        // — so we skip the nudge tier and escalate directly to the
        // refresh path (notifyStreamDead → handleStreamDead in
        // MultiViewPage → refreshStream).
        let futureBufferS = 0;
        try {
          const tr = videoEl.buffered;
          for (let i = 0; i < tr.length; i++) {
            if (tr.start(i) <= currentTime && tr.end(i) > currentTime) {
              futureBufferS = tr.end(i) - currentTime;
              break;
            }
          }
        } catch (_) { /* buffered ranges can throw before any data loads */ }
        const hasFutureBuffer = futureBufferS > 0.1;

        // Tier 0: playhead nudge — ONLY when there's future buffer.
        // Most MSE single-frame underrun stalls are fixed by a tiny
        // seek; backend-disconnect freezes are not (seeking into
        // nothing stays frozen).
        if (
          hasFutureBuffer &&
          timeSinceLastPlaying >= NUDGE_FREEZE_THRESHOLD_MS &&
          timeSinceLastPlaying < freezeThreshold &&
          nudgesThisFreeze < MAX_NUDGES_PER_FREEZE
        ) {
          try {
            const before = videoEl.currentTime;
            videoEl.currentTime = before + NUDGE_AMOUNT_S;
            nudgesThisFreeze++;
            log(
              'info',
              `[health] nudge ${nudgesThisFreeze}/${MAX_NUDGES_PER_FREEZE} (frozen ${timeSinceLastPlaying}ms at ${before.toFixed(2)}s, futureBuffer=${futureBufferS.toFixed(2)}s)`
            );
          } catch (e) {
            log('warn', `[health] nudge failed: ${e.message}`);
          }
          return;
        }

        // Fast-path: buffer drained AND past freezeThreshold —
        // upstream pipe is dead. Fires in BOTH modes:
        //   - Resilient proxy: notifyStreamDead → parent (multi-view)
        //     triggers refreshStream which re-spawns the backend
        //     ffmpeg session.
        //   - Direct upstream (single view): there's no parent
        //     handler, so we self-recover by tearing down and
        //     re-running attemptRecovery — same path the soft-
        //     recovery loop would eventually reach but without
        //     waiting through the 3-soft + 6-retry escalation chain
        //     first. The user wasn't getting any escalation at all
        //     in this branch before (logs showed back-to-back
        //     "freeze begins" with no recovery).
        if (
          !hasFutureBuffer &&
          timeSinceLastPlaying >= freezeThreshold
        ) {
          log(
            'error',
            `[health] buffer drained + frozen ${timeSinceLastPlaying}ms — upstream pipe dead, escalating`,
            { currentTime, futureBufferS, resilient: shouldUseResilientProxy }
          );
          clearInterval(healthCheckIntervalRef.current);
          healthCheckIntervalRef.current = null;
          streamUnstableRef.current = true;
          cleanupPlayer();
          setError('Stream unavailable. Refreshing…');
          // Fire notifyStreamDead in BOTH modes. Previously the
          // non-resilient branch called attemptRecovery which spent
          // ~90s burning through 6 retries + 3 fresh starts on the
          // same dead URL before eventually reaching notifyStreamDead.
          // The user saw constant freezes with no recovery for over
          // a minute. Now the dead-pipe signal hits the parent (the
          // PlayerView / MultiViewPage handler) immediately and a
          // fresh remount is triggered ~3s later — same UX both
          // modes get from the resilient proxy path.
          notifyStreamDead('buffer_drained');
          return;
        }

        if (timeSinceLastPlaying >= freezeThreshold) {
          log(
            'error',
            `[health] video frozen ${timeSinceLastPlaying}ms at currentTime=${currentTime.toFixed(2)}s (futureBuffer=${futureBufferS.toFixed(2)}s)`,
            { useResilientProxy: shouldUseResilientProxy }
          );
          clearInterval(healthCheckIntervalRef.current);
          healthCheckIntervalRef.current = null;

          if (shouldUseResilientProxy) {
            if (timeSinceLastPlaying >= MAX_STALE_TIME_MS) {
              log(
                'error',
                `[health] stream dead for ${Math.round(timeSinceLastPlaying / 1000)}s — stopping player, notifying parent for refresh`
              );
              streamUnstableRef.current = true;
              cleanupPlayer();
              setError('Stream unavailable. Refreshing…');
              notifyStreamDead('stale');
              return;
            }

            // Surface a countdown to the user instead of leaving the
            // native <video> spinner spinning silently. We still let
            // the resilient proxy try to reconnect; we just stop
            // hiding the fact that the stream is paused.
            const stalledSec = Math.round(timeSinceLastPlaying / 1000);
            const limitSec = Math.round(MAX_STALE_TIME_MS / 1000);
            setRecoveryStatus(
              `Stream paused ${stalledSec}s — backend reconnecting (gives up at ${limitSec}s)`
            );

            log(
              'info',
              `[health] frozen ${timeSinceLastPlaying}ms but resilient proxy may still recover — waiting (limit ${MAX_STALE_TIME_MS}ms)`
            );
            // Restart so MAX_STALE_TIME_MS can fire next tick.
            startHealthCheck();
            return;
          }

          attemptSoftRecovery('Stream frozen');
        }
      } else {
        // currentTime advanced: clear any leftover recovery state. The
        // timeupdate handler in initMpegts does this every second
        // already, but it stops firing during mpegts unload/load which
        // is exactly when we need this safety-net.
        if (freezeStartedAt > 0) {
          log(
            'info',
            `[health] freeze resolved after ${Date.now() - freezeStartedAt}ms (nudges used: ${nudgesThisFreeze})`
          );
          freezeStartedAt = 0;
        }
        lastKnownCurrentTimeRef.current = currentTime;
        lastPlayingTimeRef.current = Date.now();
        // Reset nudge budget — the stream is healthy again, give the
        // next freeze its own full nudge quota.
        nudgesThisFreeze = 0;

        if (isRecoveringRef.current) {
          isRecoveringRef.current = false;
        }
        if (recoveryTimeoutRef.current) {
          clearTimeout(recoveryTimeoutRef.current);
          recoveryTimeoutRef.current = null;
        }
        setRecoveryStatus((prev) => (prev == null ? prev : null));
      }
    }, checkInterval);

    log('info', `[health] started (interval=${checkInterval}ms, freezeThreshold=${freezeThreshold}ms, maxStale=${MAX_STALE_TIME_MS}ms, resilient=${shouldUseResilientProxy})`);
  };

  return { startHealthCheck };
}
