// @vitest-environment jsdom
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StreamPlayer from './StreamPlayer';

// 2026-12-23, Tropic Thunder: the player reported a stall while no other copy was free, the
// video played on, and the next freeze (10:02) was never reported, so nothing recovered it.
beforeEach(() => {
  vi.useFakeTimers();
  window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  Object.defineProperty(window.HTMLMediaElement.prototype, 'paused', { value: false, configurable: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); delete window.HTMLMediaElement.prototype.paused; });

describe('a player that freezes more than once', () => {
  it('reports the second freeze too, after it played on from the first', () => {
    const onStuck = vi.fn();
    render(<StreamPlayer src="/api/vod-stream/movie/1" onStuck={onStuck} />);
    vi.advanceTimersByTime(16000);
    expect(onStuck).toHaveBeenCalledTimes(1);
    const v = document.querySelector('video');
    for (let i = 1; i <= 60; i += 1) { v.currentTime = i; v.dispatchEvent(new Event('progress')); vi.advanceTimersByTime(1000); }
    expect(onStuck).toHaveBeenCalledTimes(1); // playing: nothing to report
    vi.advanceTimersByTime(14000);
    expect(onStuck).toHaveBeenCalledTimes(2);
  });

  it('keeps asking while frozen, but not while a probe for the next copy may still be running', () => {
    const onStuck = vi.fn();
    render(<StreamPlayer src="/api/vod-stream/movie/1" onStuck={onStuck} />);
    vi.advanceTimersByTime(30000);
    expect(onStuck).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10000);
    expect(onStuck).toHaveBeenCalledTimes(2);
  });

  it('a freeze during a switch is reported once the switch is over', () => {
    const onStuck = vi.fn();
    const { rerender } = render(<StreamPlayer src="/api/vod-stream/movie/1" />);
    vi.advanceTimersByTime(16000);
    rerender(<StreamPlayer src="/api/vod-stream/movie/1" onStuck={onStuck} />);
    vi.advanceTimersByTime(2000);
    expect(onStuck).toHaveBeenCalledTimes(1);
  });

  it('a movie that takes 12 s to start or to land on a new spot is not given up on; a freeze while playing is, in 12 s', () => {
    const onStuck = vi.fn();
    render(<StreamPlayer src="/api/vod-stream/movie/1" onStuck={onStuck} />);
    const v = document.querySelector('video');
    let t = 0;
    const play = () => { for (let i = 0; i < 5; i += 1) { v.currentTime = t += 1; v.dispatchEvent(new Event('progress')); vi.advanceTimersByTime(1000); } };
    vi.advanceTimersByTime(12000);
    play();
    v.currentTime = t = 600;
    v.dispatchEvent(new Event('seeking'));
    vi.advanceTimersByTime(1000); // the clock jumps to the new spot at once; the picture isn't there yet
    vi.advanceTimersByTime(11000);
    expect(onStuck).not.toHaveBeenCalled();
    play();
    vi.advanceTimersByTime(14000);
    expect(onStuck).toHaveBeenCalledTimes(1);
  });

  it('a slow start with data still arriving is waited for, up to 40 s', () => {
    const onStuck = vi.fn();
    render(<StreamPlayer src="/api/vod-stream/movie/1" onStuck={onStuck} />);
    const v = document.querySelector('video');
    const load = (n) => { for (let i = 0; i < n; i += 1) { v.dispatchEvent(new Event('progress')); vi.advanceTimersByTime(1000); } };
    load(35);
    expect(onStuck).not.toHaveBeenCalled();
    load(10);
    expect(onStuck).toHaveBeenCalledTimes(1);
  });
});
