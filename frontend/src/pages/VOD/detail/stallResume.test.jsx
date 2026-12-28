// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RecentSet from './recentSet';

// 2026-11-26, Katt Williams: The Last Report. One account sent ~13 s per connection and then
// went silent; every restart froze before it reached the spot, so Try again started over at
// 0:00 and saved 0:13 over 3:25. Meanwhile the copy that had played 20 minutes cleanly was
// never tried again, because every copy stayed "tried" until the page closed.

const vod = vi.hoisted(() => ({
  getMovie: vi.fn(), getSeries: vi.fn(), enrichMovie: vi.fn(), enrichSeries: vi.fn(), getSeriesEpisodes: vi.fn(),
  buildMovieStreamUrl: vi.fn((id) => `/api/vod-stream/movie/${id}`),
  buildEpisodeStreamUrl: vi.fn((id) => `/api/vod-stream/episode/${id}`),
  buildPlaybackUrl: vi.fn(), getProgress: vi.fn(), saveProgress: vi.fn(), getList: vi.fn(), setListed: vi.fn(), getSlots: vi.fn(),
}));
vi.mock('../../../services/vodService', () => ({ default: vod }));
vi.mock('../../../utils/browserCapabilities', () => ({ browserCapabilities: () => ({ canMkv: true }), pickPlaybackTier: vi.fn() }));
// eslint-disable-next-line import/first
import VodDetail from '../VodDetail';

const copy = (over) => ({ source_type: 'xtream', container_extension: 'mp4', play_state: 'works', health: { status: 'ok', label: null, reason: '', playable: true }, ...over });
const movie = (sources) => ({ movie: { title: 'The Last Report', year: 2026, runtime_secs: 3518, enriched_at: '2026-01-01' }, categories: [], sources });
const lastVideo = () => [...document.querySelectorAll('video')].at(-1);
const saved = () => vod.saveProgress.mock.calls.map((c) => c[0].position);

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  window.HTMLMediaElement.prototype.pause = vi.fn();
  vod.getProgress.mockResolvedValue({ position_s: 1800, duration_s: 3518, finished: false });
  vod.saveProgress.mockResolvedValue({ success: true });
  vod.getList.mockResolvedValue([]);
  vod.getSlots.mockResolvedValue({});
  vod.buildPlaybackUrl.mockImplementation(async (k, id) => ({ url: `/api/vod-stream/${k}/${id}`, tier: 'direct', probe: { height: 1080 } }));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('a copy that freezes on its way back to your spot', () => {
  it('freezing before the jump lands reconnects at your spot, not 0:00, and saves no 0:13', async () => {
    vod.getMovie.mockResolvedValue(movie([copy({ source_id: 386, movie_stream_id: 4875927, source_name: 'http://produsatiptv.cloudns.cc' })]));
    render(<VodDetail kind="movie" id="m:13188" onBack={() => {}} onGenre={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Resume/ }));
    await waitFor(() => expect(document.querySelector('video')).toBeTruthy());
    const v = document.querySelector('video');
    v.currentTime = 13; // playing from the top while the file's header is on its way
    fireEvent(v, new Event('timeupdate'));
    fireEvent(v, new Event('error')); // the provider went silent first
    await waitFor(() => expect(lastVideo()).not.toBe(v)); // reconnected
    const again = lastVideo();
    Object.defineProperty(again, 'duration', { value: 3518, configurable: true });
    fireEvent(again, new Event('loadedmetadata'));
    expect(again.currentTime).toBe(1797);
    expect(saved().every((p) => p >= 15)).toBe(true);
  });

  it('a position near 0:00 once you are well in is not saved', async () => {
    vod.getMovie.mockResolvedValue(movie([copy({ source_id: 50, movie_stream_id: 1388, source_name: 'http://lordstreams.live' })]));
    render(<VodDetail kind="movie" id="m:13188" onBack={() => {}} onGenre={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Resume/ }));
    await waitFor(() => expect(document.querySelector('video')).toBeTruthy());
    const v = document.querySelector('video');
    fireEvent(v, new Event('loadedmetadata'));
    fireEvent(v, new Event('seeked'));
    v.currentTime = 13;
    fireEvent(v, new Event('pause'));
    expect(saved()).not.toContain(13);
  });
});

describe('Try again, and copies tried a while ago', () => {
  it('Try again moves to another copy; one that stalled more than 2 min ago gets another turn', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vod.getProgress.mockResolvedValue(null);
    vod.getMovie.mockResolvedValue(movie([
      copy({ source_id: 50, movie_stream_id: 1388, source_name: 'http://lordstreams.live', test_ms: 1000 }),
      copy({ source_id: 386, movie_stream_id: 4875927, source_name: 'http://produsatiptv.cloudns.cc', test_ms: 2000 }),
    ]));
    render(<VodDetail kind="movie" id="m:13188" onBack={() => {}} onGenre={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Play' }));
    await waitFor(() => expect(vod.buildPlaybackUrl.mock.calls.at(-1)[1]).toBe(1388));
    await waitFor(() => expect(document.querySelector('video')).toBeTruthy());
    fireEvent(document.querySelector('video'), new Event('error')); // lordstreams hiccups
    await waitFor(() => expect(vod.buildPlaybackUrl.mock.calls.at(-1)[1]).toBe(4875927));
    await waitFor(() => expect(document.querySelectorAll('video').length).toBe(2));
    fireEvent(lastVideo(), new Event('playing')); // produsatiptv takes over
    await waitFor(() => expect(document.querySelectorAll('video').length).toBe(1));
    // produsatiptv goes silent: reconnect, reconnect, then the stuck card
    for (let i = 0; i < 3; i += 1) {
      const v = document.querySelector('video');
      fireEvent(v, new Event('error'));
      if (i < 2) await waitFor(() => expect(document.querySelector('video')).not.toBe(v));
    }
    expect(await screen.findByText('This stopped playing')).toBeTruthy();
    now += 3 * 60 * 1000; // lordstreams' hiccup was over 2 min ago
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    await waitFor(() => expect(vod.buildPlaybackUrl.mock.calls.at(-1)[1]).toBe(1388));
  });

  it('RecentSet forgets after its window', () => {
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const s = new RecentSet(1000).add(7);
    expect(s.has(7)).toBe(true);
    now = 999; expect(s.has(7)).toBe(true);
    now = 1000; expect(s.has(7)).toBe(false);
    s.add(7); s.clear(); expect(s.has(7)).toBe(false);
  });
});
