/**
 * Every threshold the recovery and health check use, for one player mode.
 */
export function getRecoveryLimits({ theatreMode, shouldUseResilientProxy }) {
  // Theatre mode drives tighter limits across the board — with 4-6
  // concurrent streams the per-stream budget has to be smaller so the
  // system total doesn't blow up.
  const MAX_TOTAL_RECOVERY_ATTEMPTS = theatreMode ? 10 : 20;
  const RECOVERY_WINDOW_MS = theatreMode ? 30000 : 60000;
  const MAX_RECOVERIES_IN_WINDOW = theatreMode ? 4 : 6;
  // Resilient proxy mode: backend has ~30-35s retry budget (20s stale
  // threshold + 3 retries with backoff). 15s catches a dead backend
  // pipe quickly enough that auto-refresh (via handleStreamDead →
  // refreshStream in MultiViewPage) can fully restore the stream
  // inside a 25-30s total window.
  //
  // Non-resilient mode (single view, direct-to-upstream): used to
  // keep a 120s ceiling, but that left the single-view player
  // staring at a frozen frame for two full minutes before any
  // escalation. Tightened to 25s — the buffer-drain fast-path now
  // fires in this mode too (see "buffer drained" branch below) so
  // we get out of a dead upstream pipe quickly.
  const MAX_STALE_TIME_MS = shouldUseResilientProxy ? 15000 : 25000;
  const MAX_SOFT_RECOVERIES = 3;

  // Playhead-nudge thresholds. Shorter than the soft-recovery escalation
  // because a nudge is cheap (a sub-frame seek on the existing video
  // element) — it never touches the backend connection, so we can try
  // it aggressively. Three attempts before we let the heavier health-
  // check tiers take over. Pattern borrowed from hls.js's
  // nudgeOffset / nudgeMaxRetry.
  //
  // CRITICAL: nudging only helps when the MSE buffer has FUTURE data
  // beyond currentTime (single-frame underrun gaps). If the buffer
  // is fully drained (no future bytes), the freeze is caused by the
  // backend pipe dropping and no amount of seeking helps. The health
  // check guards against this by skipping the nudge tier when
  // `videoEl.buffered` ends at or before currentTime — see the
  // `hasFutureBuffer` check below.
  const NUDGE_FREEZE_THRESHOLD_MS = 4000;
  const NUDGE_AMOUNT_S = 0.1;
  const MAX_NUDGES_PER_FREEZE = 2;

  return {
    MAX_TOTAL_RECOVERY_ATTEMPTS,
    RECOVERY_WINDOW_MS,
    MAX_RECOVERIES_IN_WINDOW,
    MAX_STALE_TIME_MS,
    MAX_SOFT_RECOVERIES,
    NUDGE_FREEZE_THRESHOLD_MS,
    NUDGE_AMOUNT_S,
    MAX_NUDGES_PER_FREEZE
  };
}
