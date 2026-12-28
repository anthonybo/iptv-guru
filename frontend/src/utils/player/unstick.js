import { secondsAhead } from './liveReserve';

/**
 * First aid for a frozen live picture, before the 30 s watchdog declares the stream dead.
 *
 * With video loaded ahead the stream is fine and this computer's decoder has stuck: rebuild the
 * decoder in place. With nothing ahead, loading may have stopped (a server restart does that):
 * ask for it again. Reloading or replacing the channel fixes neither faster.
 */
export const FIRST_AID_MS = 8000;
const AGAIN_MS = 10000;
const LOADED_S = 3;
const MAX_TRIES = 2; // then the watchdog reloads the player
const WINDOW_MS = 3 * 60 * 1000;

export function createUnsticker({ getHls, video, tag }) {
  let tries = [];
  /** `idleMs`: how long the picture has not moved. */
  return (idleMs) => {
    const hls = getHls();
    if (!hls || idleMs < FIRST_AID_MS || Date.now() - (tries[tries.length - 1] || 0) < AGAIN_MS) return;
    tries = tries.filter((t) => Date.now() - t < WINDOW_MS);
    if (tries.length >= MAX_TRIES) return;
    tries.push(Date.now());
    const ahead = secondsAhead(video);
    if (ahead > LOADED_S) {
      console.warn(`${tag} frozen ${Math.round(idleMs / 1000)}s with ${ahead.toFixed(0)}s loaded: restarting the decoder`);
      hls.recoverMediaError();
      video.play()?.catch?.(() => {});
    } else {
      console.warn(`${tag} frozen ${Math.round(idleMs / 1000)}s with nothing loaded: loading again`);
      hls.startLoad();
    }
  };
}
