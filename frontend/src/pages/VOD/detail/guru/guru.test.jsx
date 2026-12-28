// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GuruPlayer from './GuruPlayer';
import { cleanEpisodeTitle, copiesOf, nextEpisode } from './fromDetail';

// The Guru player (2026-11-26): full-window, its own controls, copies, next episode.
const base = {
  src: '/api/vod-stream/episode/7', title: 'North Woods Law', subtitle: "S1:E3 · Off Roadin'",
  account: { name: 'otx88.pro', detail: '1080p · direct' },
  copies: [{ id: 1, name: 'otx88.pro', state: 'works', current: true }, { id: 2, name: 'b.tv', state: 'untested' }],
  onPickCopy: () => {}, onClose: () => {},
};
const video = () => document.querySelector('video');
const at = (v, { duration, time, paused = false }) => {
  Object.defineProperty(v, 'duration', { value: duration, configurable: true });
  Object.defineProperty(v, 'paused', { value: paused, configurable: true });
  v.currentTime = time;
  fireEvent(v, new Event('timeupdate'));
};

beforeEach(() => {
  window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  window.HTMLMediaElement.prototype.pause = vi.fn();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); });

describe('Guru player', () => {
  it('plays without the browser controls, and Space, the arrows and Esc work', () => {
    const onClose = vi.fn();
    render(<GuruPlayer {...base} onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: "North Woods Law, S1:E3 · Off Roadin'" })).toBeTruthy();
    expect(video().hasAttribute('controls')).toBe(false);
    const v = video();
    at(v, { duration: 2563, time: 600 });
    fireEvent.keyDown(window, { key: ' ' });
    expect(v.pause).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(v.currentTime).toBe(610);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(v.currentTime).toBe(590);
    expect(screen.getByText('10:00')).toBeTruthy(); // where it is, as last reported
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('a converted stream seeks by restarting at that time', () => {
    render(<GuruPlayer {...base} src="/api/vod-stream/transmux/episode/7" durationHint={2563} />);
    at(video(), { duration: Infinity, time: 100 });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(video().src).toContain('t=110');
  });

  it('near the end it offers the next episode and plays it after 10 s, unless you watch the credits', () => {
    vi.useFakeTimers();
    const onPlay = vi.fn();
    const { unmount } = render(<GuruPlayer {...base} next={{ label: 'S1:E4 · Gun Country', onPlay }} />);
    at(video(), { duration: 2563, time: 2545 });
    expect(screen.getByText('S1:E4 · Gun Country')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play in 10' })).toBeTruthy();
    for (let i = 0; i < 10; i += 1) act(() => { vi.advanceTimersByTime(1000); });
    expect(onPlay).toHaveBeenCalledTimes(1);
    unmount();

    const later = vi.fn();
    render(<GuruPlayer {...base} next={{ label: 'S1:E4 · Gun Country', onPlay: later }} />);
    at(video(), { duration: 2563, time: 2545 });
    fireEvent.click(screen.getByRole('button', { name: 'Watch credits' }));
    for (let i = 0; i < 12; i += 1) act(() => { vi.advanceTimersByTime(1000); });
    expect(later).not.toHaveBeenCalled();
  });

  it('while a copy is being replaced it says where it is going; once done, which account took over', () => {
    const { rerender } = render(<GuruPlayer {...base} notice={{ text: 'otx88.pro stalled · looking for S01E03 on b.tv…', busy: true }} />);
    expect(screen.getByRole('status').textContent).toContain('looking for S01E03 on b.tv');
    rerender(<GuruPlayer {...base} notice={{ text: 'otx88.pro stalled; switched to b.tv.' }} />);
    expect(screen.getByRole('status').textContent).toContain('switched to b.tv');
  });

  it('out of copies and reconnects, a card stays up with Try again until it plays again', () => {
    const onRetry = vi.fn();
    render(<GuruPlayer {...base} onRetry={onRetry} notice={{ text: 'otx88.pro keeps stalling, and no other working account has S01E01.', stuck: true }} />);
    const card = screen.getByRole('alert');
    expect(card.textContent).toContain('keeps stalling');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
    at(video(), { duration: 2563, time: 2 });
    expect(screen.queryByRole('alert')).toBeTruthy(); // barely moved
    at(video(), { duration: 2563, time: 5 });
    expect(screen.queryByRole('alert')).toBeNull(); // playing again
  });

  it('the Copies panel switches account by hand', () => {
    const onPickCopy = vi.fn();
    render(<GuruPlayer {...base} onPickCopy={onPickCopy} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copies and episodes' }));
    fireEvent.click(screen.getByText('b.tv').closest('button'));
    expect(onPickCopy).toHaveBeenCalledWith(2);
  });
});

describe('what the player shows', () => {
  it("keeps only the episode's own name from a provider title", () => {
    expect(cleanEpisodeTitle("North Woods Law - S01E03 - Off Roadin'", 'North Woods Law')).toBe("Off Roadin'");
    expect(cleanEpisodeTitle('North Woods Law - Off Roadin', 'North Woods Law')).toBe('Off Roadin');
    expect(cleanEpisodeTitle('The Detail', 'The Wire')).toBe('The Detail');
    expect(cleanEpisodeTitle('S01E03', 'X')).toBe('S01E03');
  });

  it('the next episode runs on into the next season', () => {
    const seasons = [
      { season_number: 2, episodes: [{ episode_number: 1, episode_stream_id: 21 }] },
      { season_number: 1, episodes: [{ episode_number: 2, episode_stream_id: 12 }, { episode_number: 1, episode_stream_id: 11 }] },
    ];
    expect(nextEpisode(seasons, { seasonNumber: 1, episode_number: 1 }).episode_stream_id).toBe(12);
    expect(nextEpisode(seasons, { seasonNumber: 1, episode_number: 2 }).episode_stream_id).toBe(21);
    expect(nextEpisode(seasons, { seasonNumber: 2, episode_number: 1 })).toBeNull();
  });

  it('one copy per account, the playing one first, failing ones last', () => {
    const c = copiesOf([
      { source_id: 9, source_name: 'http://bad.tv/', play_state: 'fails' },
      { source_id: 3, source_name: 'http://a.tv/', play_state: 'works' },
      { source_id: 3, source_name: 'http://a.tv/', play_state: 'works' },
      { source_id: 5, source_name: 'http://new.tv/' },
    ], 5);
    expect(c.map((x) => x.id)).toEqual([5, 3, 9]);
  });

  it("an account whose test is old says so, without its old time; same-named accounts get their number", () => {
    const c = copiesOf([
      { source_id: 7, source_name: 'http://p.cc:8080/', play_state: 'untested', test_ms: 2900 },
      { source_id: 8, source_name: 'http://p.cc:8080/', play_state: 'works', test_ms: 1500 },
    ], 8);
    expect(c.find((x) => x.id === 7)).toMatchObject({ name: 'p.cc:8080 · #7', stale: true, detail: '' });
    expect(c.find((x) => x.id === 8)).toMatchObject({ name: 'p.cc:8080 · #8', detail: 'started in 1.5 s' });
  });
});
