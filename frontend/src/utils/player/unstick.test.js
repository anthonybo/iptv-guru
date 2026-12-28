import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createUnsticker, FIRST_AID_MS } from './unstick';

const make = (end) => {
  const hls = { recoverMediaError: vi.fn(), startLoad: vi.fn() };
  const video = { currentTime: 10, buffered: { length: 1, start: () => 0, end: () => end }, play: vi.fn() };
  return { hls, unstick: createUnsticker({ getHls: () => hls, video, tag: '[t]' }) };
};
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1e12); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('restarts the decoder when there is video to play, but not at every check', () => {
  const { hls, unstick } = make(50);
  unstick(FIRST_AID_MS - 1);
  expect(hls.recoverMediaError).not.toHaveBeenCalled();
  unstick(FIRST_AID_MS);
  vi.advanceTimersByTime(5000); unstick(FIRST_AID_MS + 5000);
  expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(5000); unstick(FIRST_AID_MS + 10000);
  expect(hls.recoverMediaError).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(20000); unstick(FIRST_AID_MS); // twice is enough...
  expect(hls.recoverMediaError).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(180000); unstick(FIRST_AID_MS); // ...for a few minutes
  expect(hls.recoverMediaError).toHaveBeenCalledTimes(3);
  expect(hls.startLoad).not.toHaveBeenCalled();
});

it('asks for video again when none is loaded', () => {
  const { hls, unstick } = make(10.2);
  unstick(FIRST_AID_MS);
  expect(hls.startLoad).toHaveBeenCalledTimes(1);
  expect(hls.recoverMediaError).not.toHaveBeenCalled();
});
