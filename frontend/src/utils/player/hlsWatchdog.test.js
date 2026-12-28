// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('hls.js', () => ({ default: { isSupported: () => false } })); // Safari's path: a plain <video>
import { initializeHlsPlayer } from './initHls';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe');
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

const start = () => {
  const box = document.body.appendChild(document.createElement('div'));
  const dead = { current: false };
  const notifyStreamDead = vi.fn(() => { dead.current = true; });
  const video = { current: null };
  const noop = () => {};
  initializeHlsPlayer({
    log: noop, sessionId: 's', selectedChannel: { sourceId: 1, name: 'US | Reelz' }, getChannelId: () => 'x', muted: true,
    containerRef: { current: box }, videoElementRef: video, playerInstanceRef: { current: null },
    currentChannelIdRef: { current: null }, isInitializingRef: { current: false }, hasCalledOnStreamDeadRef: dead,
    setError: noop, setLoading: noop, setRecoveryStatus: noop, setVideoQuality: noop, setVideoElementKey: noop,
    addTrackedListener: (el, type, fn) => el.addEventListener(type, fn), notifyStreamDead
  });
  return { video, notifyStreamDead };
};

it('notices a second freeze after the stream came back on its own', () => {
  const { video, notifyStreamDead } = start();
  vi.advanceTimersByTime(36000);
  expect(notifyStreamDead).toHaveBeenCalledTimes(1);
  // No replacement was found, and the provider starts sending again, then stops.
  video.current.dispatchEvent(new Event('playing'));
  vi.advanceTimersByTime(36000);
  expect(notifyStreamDead).toHaveBeenCalledTimes(2);
});

it('does not call a tile frozen when its clock went back but keeps moving', () => {
  const { video, notifyStreamDead } = start();
  let now = 500;
  Object.defineProperty(video.current, 'currentTime', { get: () => now, set: (v) => { now = v; } });
  vi.advanceTimersByTime(6000);
  now = 20; // the decoder was restarted
  for (let i = 0; i < 12; i += 1) { now += 5; vi.advanceTimersByTime(5000); }
  expect(notifyStreamDead).not.toHaveBeenCalled();
});

it('does call it frozen when restarting only moves the clock', () => {
  const { video, notifyStreamDead } = start();
  let now = 98;
  Object.defineProperty(video.current, 'currentTime', { get: () => now, set: (v) => { now = v; } });
  vi.advanceTimersByTime(6000);
  // Restarted every 15 s, landing somewhere else each time, and never playing from there.
  [40, 98, 0].forEach((t) => { now = t; vi.advanceTimersByTime(15000); });
  expect(notifyStreamDead).toHaveBeenCalledTimes(1);
});
