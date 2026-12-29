// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PlayerTapPrompt, { useStartBlocked } from './PlayerTapPrompt';
import { applyMuted, blockedOf, playInPage, startVideo } from '../../utils/player/startVideo';

afterEach(cleanup);
const no = () => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));

/** An iPhone's video: starts with sound only during a tap, and saving power not even without. */
const phoneVideo = ({ savingPower = false } = {}) => {
  const video = document.createElement('video');
  video.tapping = false;
  video.started = false;
  video.play = vi.fn(() => {
    if (!video.tapping && (savingPower || !video.muted)) return no();
    video.started = true;
    return Promise.resolve();
  });
  return video;
};
const Player = ({ video, muted = false }) => <PlayerTapPrompt video={video} blocked={useStartBlocked(video)} muted={muted} />;

it('plays without sound when sound is refused, and one tap brings the sound', async () => {
  const video = phoneVideo();
  render(<Player video={video} />);
  await act(() => startVideo(video));
  expect(video.started).toBe(true);
  expect(video.muted).toBe(true);
  applyMuted(video, false);              // the page saying "sound on" again must not stop the picture
  expect(video.muted).toBe(true);
  video.tapping = true;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tap for sound' })); });
  expect(video.muted).toBe(false);
  expect(screen.queryByRole('button')).toBeNull();
});

it('asks for a tap when the phone refuses to start at all', async () => {
  const video = phoneVideo({ savingPower: true });
  render(<Player video={video} />);
  await act(() => startVideo(video));
  expect(video.started).toBe(false);
  video.tapping = true;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tap to play' })); });
  expect(video.started).toBe(true);
  expect(video.muted).toBe(false);
  expect(screen.queryByRole('button')).toBeNull();
});

it('says nothing when the browser just plays, or the stream was replaced while starting', async () => {
  const video = phoneVideo();
  video.tapping = true;
  await startVideo(video);
  expect(blockedOf(video)).toBeNull();
  expect(video.muted).toBe(false);
  const gone = document.createElement('video');
  gone.play = () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' }));
  await startVideo(gone);
  expect(blockedOf(gone)).toBeNull();
  expect(gone.muted).toBe(false);
});

it('marks the video to play inside the page', () => {
  const video = document.createElement('video');
  playInPage(video);
  expect(video.hasAttribute('playsinline')).toBe(true);
});
