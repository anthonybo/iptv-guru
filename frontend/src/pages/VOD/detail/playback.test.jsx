// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectiveHeight, labelForHeight } from './playbackLabels';
import StreamPlayer from './StreamPlayer';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('playback details', () => {
  it('names a widescreen picture by its width: 1280×714 is 720p, 1920×800 is 1080p', () => {
    expect(labelForHeight(effectiveHeight(714, 1280))).toBe('720p');
    expect(labelForHeight(effectiveHeight(800, 1920))).toBe('1080p');
    expect(labelForHeight(effectiveHeight(480, 640))).toBe('480p');
  });

  it('reports a copy whose clock stops for 5 s while playing, even without a "waiting" event, once', () => {
    vi.useFakeTimers();
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    const onStuck = vi.fn();
    render(<StreamPlayer src="/api/vod-stream/movie/1" onStuck={onStuck} />);
    const v = document.querySelector('video');
    let paused = false;
    Object.defineProperty(v, 'paused', { get: () => paused, configurable: true });
    Object.defineProperty(v, 'buffered', { get: () => ({ length: 1, start: () => 0, end: () => 999 }), configurable: true }); // plenty buffered: not starving
    v.currentTime = 100;
    vi.advanceTimersByTime(4000);
    v.currentTime = 101; // still moving
    vi.advanceTimersByTime(4000);
    paused = true; // the user paused: never a stall
    vi.advanceTimersByTime(30000);
    expect(onStuck).not.toHaveBeenCalled();
    paused = false; // playing again, frozen (no 'waiting' event, as on 2026-11-25)
    vi.advanceTimersByTime(4000);
    expect(onStuck).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(onStuck).toHaveBeenCalledWith(101, 'stalled');
    fireEvent(v, new Event('error'));
    expect(onStuck).toHaveBeenCalledTimes(1);
  });

  it('a converted stream gets a timeline: +30 s restarts it 30 s later, and positions count from there', () => {
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    const onProgress = vi.fn();
    render(<StreamPlayer src="/api/vod-stream/transmux/movie/7?mode=audio_only" durationHint="4328.000" startAt={600} onProgress={onProgress} />);
    const v = document.querySelector('video');
    expect(v.getAttribute('src') || v.src).toContain('t=600');
    expect(document.querySelector('input[type=range]').max).toBe('4328');
    fireEvent.click(document.querySelector('button[aria-label="Forward 30 seconds"]'));
    expect(document.querySelector('video').src).toContain('t=630');
    const v2 = document.querySelector('video');
    v2.currentTime = 5;
    fireEvent(v2, new Event('pause'));
    expect(onProgress).toHaveBeenLastCalledWith(635, null, true);
  });

  it('a file that plays as-is keeps the browser timeline (no extra bar)', () => {
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    render(<StreamPlayer src="/api/vod-stream/movie/7" durationHint={4328} />);
    expect(document.querySelector('input[type=range]')).toBeNull();
  });

  it('switches early when data stops arriving and the buffer is running out, before the picture freezes', () => {
    vi.useFakeTimers();
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    const onStuck = vi.fn();
    render(<StreamPlayer src="/api/vod-stream/movie/1" onStuck={onStuck} />);
    const v = document.querySelector('video');
    Object.defineProperty(v, 'paused', { get: () => false, configurable: true });
    let end = 300;
    Object.defineProperty(v, 'buffered', { get: () => ({ length: 1, start: () => 0, end: () => end }), configurable: true });
    let t = 290;
    // Still playing (the clock moves every second), but no data arrives and only ~10 s, then <8 s, are left.
    for (let i = 0; i < 3; i += 1) { v.currentTime = t += 1; vi.advanceTimersByTime(1000); }
    expect(onStuck).not.toHaveBeenCalled(); // 7 s left but data stopped only 3 s ago
    v.currentTime = t += 1; fireEvent(v, new Event('progress')); end = 300; vi.advanceTimersByTime(1000);
    expect(onStuck).not.toHaveBeenCalled(); // data arrived: fine
    for (let i = 0; i < 5; i += 1) { v.currentTime = t += 1; vi.advanceTimersByTime(1000); }
    expect(onStuck).toHaveBeenCalledWith(expect.any(Number), 'starving');
  });

  it('the next copy loads hidden while the current keeps playing, and swaps in once it plays', async () => {
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    const { default: HandoffPlayer } = await import('./HandoffPlayer');
    const { rerender } = render(<HandoffPlayer src="/api/vod-stream/movie/1" />);
    expect(document.querySelectorAll('video').length).toBe(1);
    rerender(<HandoffPlayer src="/api/vod-stream/movie/2" startAt={600} />);
    const vids = document.querySelectorAll('video');
    expect(vids.length).toBe(2); // old still playing, new loading
    expect(vids[0].src).toContain('/movie/1');
    expect(vids[1].muted).toBe(true);
    fireEvent(vids[1], new Event('playing'));
    await waitFor(() => expect(document.querySelectorAll('video').length).toBe(1));
    expect(document.querySelector('video').src).toContain('/movie/2');
  });
});
