/**
 * How far behind live an HLS player sits, and a report of whether that is enough.
 *
 * Providers send video in lumps, not steadily. Measured 2026-12-25: 6-8 s apart on one account,
 * 11 s at worst. The wall sat 8 s behind live, so each long gap froze a tile. And past 24 s
 * behind, the player jumped forward to 8 s again, throwing away the reserve a stall had built.
 */
import reportMachine, { screenRate } from './machineReport';

const SEGMENT_S = 2; // routes/streamHls.js: -hls_time
const RESERVE_S = 24; // twice the worst gap
const MAX_BEHIND_S = 54; // the server keeps the last 60 s (-hls_list_size 30)

export const liveReserveConfig = {
  liveSyncDurationCount: RESERVE_S / SEGMENT_S,
  liveMaxLatencyDurationCount: MAX_BEHIND_S / SEGMENT_S,
  // Hold everything between the picture and live, however far behind a stall has left it.
  maxBufferLength: 60
};

/** Seconds of video loaded ahead of the picture. */
export function secondsAhead(video) {
  const { buffered, currentTime } = video;
  for (let i = 0; i < buffered.length; i += 1) {
    if (buffered.start(i) <= currentTime + 0.5 && buffered.end(i) > currentTime) return buffered.end(i) - currentTime;
  }
  return 0;
}

const REPORT_MS = 60000;

/**
 * One line a minute while the page is visible: pauses mean video arrived late, dropped
 * frames mean this computer could not draw it in time. `tick()` is called every few seconds.
 */
export function createHealthReport(video, tag) {
  let since = Date.now();
  let lowest = Infinity;
  let pauses = 0;
  const frames = () => video.getVideoPlaybackQuality?.() || { droppedVideoFrames: 0, totalVideoFrames: 0 };
  let last = frames();
  let total = 0;
  let dropped = 0;
  let restarts = 0;
  let checks = 0;
  let badChecks = 0; // checks where over half the frames since the last one were dropped
  const reset = () => { since = Date.now(); lowest = Infinity; pauses = 0; last = frames(); total = 0; dropped = 0; restarts = 0; checks = 0; badChecks = 0; };
  return {
    paused() { pauses += 1; },
    tick() {
      if (document.hidden) { reset(); return; } // a hidden tab draws nothing: its counts say nothing
      if (!video.paused) lowest = Math.min(lowest, secondsAhead(video));
      const now = frames();
      // Restarting the decoder sets the counts back to 0.
      if (now.totalVideoFrames < last.totalVideoFrames) { restarts += 1; last = { droppedVideoFrames: 0, totalVideoFrames: 0 }; }
      const shown = now.totalVideoFrames - last.totalVideoFrames;
      const lost = now.droppedVideoFrames - last.droppedVideoFrames;
      total += shown; dropped += lost; checks += 1;
      if (shown > 0 && lost > shown / 2) badChecks += 1;
      last = now;
      if (Date.now() - since < REPORT_MS) return;
      const line = `${tag} health: ${pauses} pause(s), reserve ${secondsAhead(video).toFixed(0)}s (lowest ${Number.isFinite(lowest) ? lowest.toFixed(0) : '?'}s), dropped ${dropped} of ${total} frames, bad in ${badChecks} of ${checks} checks, ${restarts} restart(s)`;
      if (dropped > total * 0.1 || restarts) {
        reportMachine();
        screenRate().then((r) => console.info(`${line}, ${r}`));
      } else console.info(line);
      reset();
    }
  };
}
