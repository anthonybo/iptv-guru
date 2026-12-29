// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import useStreamDeadRecovery from './useStreamDeadRecovery';

// 2026-11-28: USA Reelz on an account full with other people died every minute or so. Each
// refresh played for a moment, which cleared the guard, so it was refreshed 30 times in 25
// minutes and never moved to another account.
const tile = { id: 'xtream_389', sourceId: 51, name: 'USA Reelz' };
const played = () => window.dispatchEvent(new CustomEvent('iptv:streamPlaying', { detail: { sourceId: 51, channelId: 'xtream_389' } }));

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a tile declared dead', () => {
  it('is refreshed first; one that keeps dying after brief plays moves to Find Alternative on the third death', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refreshStream = vi.fn();
    const handleFindAlternative = vi.fn();
    const { result } = renderHook(() => useStreamDeadRecovery({ refreshStream, handleFindAlternative }));
    for (let i = 0; i < 2; i += 1) {
      result.current(tile);
      played(); // the refresh plays for a moment...
      vi.advanceTimersByTime(60 * 1000); // ...and dies again a minute later
    }
    expect(refreshStream).toHaveBeenCalledTimes(2);
    expect(handleFindAlternative).not.toHaveBeenCalled();
    result.current(tile);
    expect(handleFindAlternative).toHaveBeenCalledWith(tile, true);
    expect(refreshStream).toHaveBeenCalledTimes(2);
  });

  it('deaths more than 5 minutes apart are each just refreshed', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const refreshStream = vi.fn();
    const handleFindAlternative = vi.fn();
    const { result } = renderHook(() => useStreamDeadRecovery({ refreshStream, handleFindAlternative }));
    for (let i = 0; i < 4; i += 1) {
      result.current(tile);
      played();
      vi.advanceTimersByTime(6 * 60 * 1000);
    }
    expect(refreshStream).toHaveBeenCalledTimes(4);
    expect(handleFindAlternative).not.toHaveBeenCalled();
  });

  it('a refresh that never plays within 12 s goes to Find Alternative (as before)', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const handleFindAlternative = vi.fn();
    const { result } = renderHook(() => useStreamDeadRecovery({ refreshStream: vi.fn(), handleFindAlternative }));
    result.current(tile);
    vi.advanceTimersByTime(12000);
    expect(handleFindAlternative).toHaveBeenCalledWith(tile, true, { unlessPlaying: true });
  });

  it('leaving the page ends the wait, so no saved tile is swapped behind the user\'s back', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const handleFindAlternative = vi.fn();
    const { result, unmount } = renderHook(() => useStreamDeadRecovery({ refreshStream: vi.fn(), handleFindAlternative }));
    result.current(tile);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60000);
    expect(handleFindAlternative).not.toHaveBeenCalled();
  });

  it.each([[true, 0], [false, 1]])('three freezes with video loaded, other tiles freezing too: %s', (together, swaps) => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refreshStream = vi.fn();
    const handleFindAlternative = vi.fn();
    const { result } = renderHook(() => useStreamDeadRecovery({ refreshStream, handleFindAlternative }));
    const other = { id: 'xtream_208', sourceId: 804, name: 'Reelz Channel' };
    for (let i = 0; i < 3; i += 1) {
      result.current(tile, 'local_stall');
      played();
      if (together) {
        result.current(other, 'local_stall');
        window.dispatchEvent(new CustomEvent('iptv:streamPlaying', { detail: { sourceId: 804, channelId: 'xtream_208' } }));
      }
      vi.advanceTimersByTime(90 * 1000);
    }
    expect(handleFindAlternative).toHaveBeenCalledTimes(swaps);
    expect(refreshStream).toHaveBeenCalledTimes(together ? 6 : 2);
  });
});
