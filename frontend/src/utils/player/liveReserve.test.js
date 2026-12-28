// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHealthReport, liveReserveConfig, secondsAhead } from './liveReserve';

const ranges = (...r) => ({ length: r.length, start: (i) => r[i][0], end: (i) => r[i][1] });
beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('outlasts the longest gap measured, and stays inside what the server keeps', () => {
  expect(liveReserveConfig.liveSyncDurationCount * 2).toBeGreaterThan(11 * 2);
  expect(liveReserveConfig.liveMaxLatencyDurationCount).toBeGreaterThan(liveReserveConfig.liveSyncDurationCount * 2);
  expect(liveReserveConfig.liveMaxLatencyDurationCount).toBeLessThan(30);
});

it('measures the range the picture is in', () => {
  expect(secondsAhead({ currentTime: 12, buffered: ranges([0, 5], [10, 30]) })).toBe(18);
  expect(secondsAhead({ currentTime: 7, buffered: ranges([0, 5], [10, 30]) })).toBe(0);
});

it('reports pauses and dropped frames, for visible time only', () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  let hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  const q = { droppedVideoFrames: 0, totalVideoFrames: 0 };
  const report = createHealthReport({ currentTime: 0, paused: false, buffered: ranges([0, 20]), getVideoPlaybackQuality: () => ({ ...q }) }, '[t]');
  hidden = true; q.droppedVideoFrames = 500; q.totalVideoFrames = 500; vi.advanceTimersByTime(130000); report.tick();
  expect(info).not.toHaveBeenCalled();
  hidden = false; report.paused(); q.droppedVideoFrames = 510; q.totalVideoFrames = 7500; vi.advanceTimersByTime(121000); report.tick();
  expect(info).toHaveBeenCalledWith('[t] health: 1 pause(s), reserve 20s (lowest 20s), dropped 10 of 7000 frames, bad in 0 of 1 checks, 0 restart(s)');
});

it('keeps counting through decoder restarts, and says how the whole page is doing', async () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
  vi.stubGlobal('requestAnimationFrame', (fn) => setTimeout(fn, 16));
  const q = { droppedVideoFrames: 0, totalVideoFrames: 0 };
  const report = createHealthReport({ currentTime: 0, paused: false, buffered: ranges([0, 20]), getVideoPlaybackQuality: () => ({ ...q }) }, '[t]');
  for (let i = 1; i <= 5; i += 1) { Object.assign(q, { droppedVideoFrames: 100, totalVideoFrames: 300 - i }); vi.advanceTimersByTime(15000); report.tick(); }
  await vi.advanceTimersByTimeAsync(6000);
  expect(info.mock.calls.flat().join()).toMatch(/dropped 400 of \d+ frames.*3 restart\(s\), \d+ screen updates/);
});
