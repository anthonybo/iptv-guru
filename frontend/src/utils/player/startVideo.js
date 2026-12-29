/**
 * Starts a live video, also where the browser refuses to.
 *
 * iPhones only play inside the page when the video says so (playsinline), and only start with sound
 * right after a tap; finding the stream takes longer than that. The refusal used to be ignored, so
 * the page said "Connecting" for ever over a video that had loaded and stood still (2026-12-28).
 *
 * Refused with sound: starts without, and `blockedOf(video)` is 'sound'. Refused even then (an
 * iPhone saving power): 'play'. Either way one tap, `unblock`, puts it right.
 */
const EVENT = 'startblocked';

const setBlocked = (video, reason) => {
  if (reason) video.dataset.startBlocked = reason; else delete video.dataset.startBlocked;
  video.dispatchEvent(new Event(EVENT));
};
const refused = (e) => e?.name === 'NotAllowedError';

export const blockedOf = (video) => video?.dataset.startBlocked || null;

export function onBlockedChange(video, fn) {
  video.addEventListener(EVENT, fn);
  return () => video.removeEventListener(EVENT, fn);
}

export function playInPage(video) {
  video.playsInline = true;
  video.setAttribute('playsinline', '');
}

export async function startVideo(video) {
  try {
    await video.play();
  } catch (e) {
    if (!refused(e)) return; // replaced or closed while starting
    if (video.muted) { setBlocked(video, 'play'); return; }
    video.muted = true;
    setBlocked(video, 'sound');
    try { await video.play(); } catch (again) { if (refused(again)) setBlocked(video, 'play'); }
  }
}

/** Sound on or off as the page asks. Turning it on without a tap would stop the video, so wait for one. */
export function applyMuted(video, muted) {
  if (!muted && blockedOf(video)) return;
  video.muted = muted;
  if (muted && blockedOf(video) === 'sound') setBlocked(video, null);
}

/** Call from a tap. */
export function unblock(video, muted) {
  setBlocked(video, null);
  video.muted = muted;
  return startVideo(video);
}
