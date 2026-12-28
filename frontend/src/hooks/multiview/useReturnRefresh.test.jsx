// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import useReturnRefresh, { CHECK_MS, HIDDEN_MS } from './useReturnRefresh';

const streams = [{ id: 'a', sourceId: 1, name: 'Playing' }, { id: 'b', sourceId: 2, name: 'Frozen' }, { id: 'c', sourceId: 3, name: 'No picture' }];
let hidden;
const setHidden = (v) => { hidden = v; document.dispatchEvent(new Event('visibilitychange')); };
const video = (tile) => document.querySelector(`[data-tile="${tile}"] video`);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  document.body.innerHTML = '<div data-tile="1_a"><video></video></div><div data-tile="2_b"><video></video></div><div data-tile="3_c"></div>';
  [['1_a', 10], ['2_b', 20]].forEach(([t, at]) => Object.defineProperty(video(t), 'currentTime', { value: at, writable: true }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

it('refreshes only the tiles that are stuck when you come back', () => {
  const refresh = vi.fn();
  renderHook(() => useReturnRefresh(streams, refresh));
  setHidden(true);
  vi.advanceTimersByTime(HIDDEN_MS + 1000);
  setHidden(false);
  video('1_a').currentTime = 13.9;
  vi.advanceTimersByTime(CHECK_MS + 1000);
  expect(refresh.mock.calls).toEqual([['b', 2], ['c', 3]]);
});

it('leaves everything alone after a short absence', () => {
  const refresh = vi.fn();
  renderHook(() => useReturnRefresh(streams, refresh));
  setHidden(true);
  vi.advanceTimersByTime(5000);
  setHidden(false);
  vi.advanceTimersByTime(CHECK_MS + 1000);
  expect(refresh).not.toHaveBeenCalled();
});
