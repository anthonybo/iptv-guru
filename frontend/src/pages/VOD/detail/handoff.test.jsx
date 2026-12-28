// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Copy switching (review, 2026-11-26): the hidden copy must be the same <video>
// once it takes over, a switch back cancels the one loading, Play from start
// restarts the copy on screen, and a position is saved only for what it belongs to.
const vod = vi.hoisted(() => ({ getProgress: vi.fn(), saveProgress: vi.fn() }));
vi.mock('../../../services/vodService', () => ({ default: vod }));
// eslint-disable-next-line import/first
import HandoffPlayer from './HandoffPlayer';
// eslint-disable-next-line import/first
import useVodProgress from './useVodProgress';

beforeEach(() => {
  window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  vod.getProgress.mockResolvedValue(null);
  vod.saveProgress.mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

const videos = () => [...document.querySelectorAll('video')];

describe('copy switch', () => {
  it('the copy loaded hidden is the same <video> once it takes over (no second start)', () => {
    const { rerender } = render(<HandoffPlayer src="/api/vod-stream/movie/1" />);
    rerender(<HandoffPlayer src="/api/vod-stream/movie/2" startAt={600} />);
    const hidden = videos()[1];
    expect(hidden.muted).toBe(true);
    act(() => { fireEvent(hidden, new Event('playing')); });
    expect(videos()).toEqual([hidden]);
    expect(hidden.isConnected).toBe(true);
    expect(hidden.muted).toBe(false);
    expect(hidden.src).toContain('/movie/2');
  });

  it('switching back to the copy on screen cancels the one still loading', () => {
    vi.useFakeTimers();
    const { rerender } = render(<HandoffPlayer src="/a" />);
    rerender(<HandoffPlayer src="/b" />);
    expect(videos().length).toBe(2);
    rerender(<HandoffPlayer src="/a" />);
    expect(videos().length).toBe(1);
    act(() => { vi.advanceTimersByTime(20000); });
    expect(videos().map((v) => new URL(v.src).pathname)).toEqual(['/a']);
  });

  it('Play from start restarts the copy on screen; a new start point alone does not', () => {
    const src = '/api/vod-stream/transmux/movie/7';
    const { rerender } = render(<HandoffPlayer src={src} startAt={1200} restartKey={1} />);
    expect(videos()[0].src).toContain('t=1200');
    rerender(<HandoffPlayer src={src} startAt={0} restartKey={1} />); // a switch on its way sets startAt first
    expect(videos()[0].src).toContain('t=1200');
    rerender(<HandoffPlayer src={src} startAt={0} restartKey={2} />);
    expect(videos().length).toBe(1);
    expect(videos()[0].src).not.toContain('t=');
  });

  it("each player reports progress with what it was playing, and the old episode's isn't saved under the new one", async () => {
    const onProgress = vi.fn();
    const { rerender } = render(<HandoffPlayer src="/e4" progressKey="9004" onProgress={onProgress} />);
    rerender(<HandoffPlayer src="/e5" progressKey="9005" onProgress={onProgress} />);
    const old = videos()[0];
    old.currentTime = 2530;
    fireEvent(old, new Event('pause'));
    expect(onProgress).toHaveBeenLastCalledWith(2530, null, true, '9004');

    const e5 = { episode_stream_id: 9005, episode_number: 5, seasonNumber: 1 };
    const { result } = renderHook(() => useVodProgress({ kind: 'series', id: 's1', row: { title: 'The Wire' }, playingEpisode: e5 }));
    result.current.onProgress(2530, 3000, true, '9004');
    expect(vod.saveProgress).not.toHaveBeenCalled();
    result.current.onProgress(60, 3000, true, '9005');
    expect(vod.saveProgress).toHaveBeenCalledWith(expect.objectContaining({ itemId: 's1', position: 60, episodeId: 9005 }));
  });

  it('the copy that takes over reports its own picture height (the quality menu shows it)', () => {
    const onHeightChange = vi.fn();
    const { rerender } = render(<HandoffPlayer src="/hd" onHeightChange={onHeightChange} />);
    rerender(<HandoffPlayer src="/sd" onHeightChange={onHeightChange} />);
    const hidden = videos()[1];
    Object.defineProperty(hidden, 'videoHeight', { value: 720, configurable: true });
    Object.defineProperty(hidden, 'videoWidth', { value: 1280, configurable: true });
    fireEvent(hidden, new Event('loadedmetadata')); // while still hidden: not its turn to report
    expect(onHeightChange).not.toHaveBeenCalledWith(720);
    act(() => { fireEvent(hidden, new Event('playing')); });
    expect(onHeightChange).toHaveBeenLastCalledWith(720);
  });

  it("after switching account mid-episode, the episode on screen keeps saving (the new list hasn't its id)", () => {
    const e5 = { episode_stream_id: 9005, episode_number: 5, seasonNumber: 2 };
    const { result, rerender } = renderHook((p) => useVodProgress({ kind: 'series', id: 's1', row: { title: 'The Wire' }, ...p }),
      { initialProps: { playingEpisode: e5 } });
    rerender({ playingEpisode: null }); // the other account's episodes loaded
    result.current.onProgress(2400, 3000, true, '9005');
    expect(vod.saveProgress).toHaveBeenCalledWith(expect.objectContaining({ position: 2400, episodeId: 9005, season: 2, episode: 5 }));
    expect(result.current.playingEpisode).toBe(e5);
  });
});
