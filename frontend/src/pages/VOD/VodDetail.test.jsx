// @vitest-environment jsdom
import React from 'react';
import { act, within, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Smoke cover for the VOD detail page: a movie and a series render from
// mocked API responses, the sources list shows and expands, and Play mounts
// the player area. vodService is mocked; nothing touches the network.

const vod = vi.hoisted(() => ({
  getMovie: vi.fn(),
  getSeries: vi.fn(),
  enrichMovie: vi.fn(),
  enrichSeries: vi.fn(),
  getSeriesEpisodes: vi.fn(),
  buildMovieStreamUrl: vi.fn((id) => `/api/vod-stream/movie/${id}`),
  buildEpisodeStreamUrl: vi.fn((id) => `/api/vod-stream/episode/${id}`),
  buildPlaybackUrl: vi.fn(),
  getProgress: vi.fn(),
  saveProgress: vi.fn(),
  getList: vi.fn(),
  setListed: vi.fn(),
  getSlots: vi.fn(),
}));

vi.mock('../../services/vodService', () => ({ default: vod }));
vi.mock('../../utils/browserCapabilities', () => ({
  browserCapabilities: () => ({ canMkv: true }),
  pickPlaybackTier: vi.fn(),
}));

// eslint-disable-next-line import/first
import VodDetail from './VodDetail';

const src = (over) => ({
  source_type: 'xtream',
  container_extension: 'mp4',
  health: { status: 'ok', label: null, reason: '', playable: true },
  ...over,
});

const MOVIE = {
  movie: { title: 'Heat', year: 1995, runtime_secs: 10200, enriched_at: '2026-01-01', overview: 'A heist.' },
  categories: [],
  sources: [
    src({ source_id: 1, movie_stream_id: 101, source_name: 'http://alpha.tv/', source_username: 'ua' }),
    src({ source_id: 2, movie_stream_id: 102, source_name: 'http://beta.tv/', source_username: 'ub' }),
  ],
};

const SERIES = {
  series: { title: 'The Wire', year: 2002, enriched_at: '2026-01-01' },
  categories: [],
  sources: [src({ source_id: 3, series_source_id: 301, source_name: 'http://gamma.tv/', source_username: 'ug' })],
};

const EPISODES = {
  seasons: [
    {
      season_number: 1,
      episodes: [
        { episode_stream_id: 9001, episode_number: 1, title: 'The Target', container_extension: 'mp4' },
        { episode_stream_id: 9002, episode_number: 2, title: 'The Detail', container_extension: 'mp4' },
      ],
    },
  ],
};

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  window.HTMLMediaElement.prototype.pause = vi.fn();
  vod.getMovie.mockResolvedValue(MOVIE);
  vod.getSeries.mockResolvedValue(SERIES);
  vod.getSeriesEpisodes.mockResolvedValue(EPISODES);
  vod.getProgress.mockResolvedValue(null);
  vod.saveProgress.mockResolvedValue({ success: true });
  vod.getList.mockResolvedValue([]);
  vod.setListed.mockResolvedValue();
  vod.getSlots.mockResolvedValue({});
  vod.buildPlaybackUrl.mockImplementation(async (k, id) => ({
    url: `/api/vod-stream/${k}/${id}`,
    tier: 'direct',
    probe: { height: 1080 },
  }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('VodDetail', () => {
  it('renders a movie with title, Play button and sources list', async () => {
    render(<VodDetail kind="movie" id="m1" onBack={() => {}} onGenre={() => {}} />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Heat' })).toBeTruthy();
    expect(vod.getMovie).toHaveBeenCalledWith('m1');
    expect(vod.enrichMovie).not.toHaveBeenCalled();
    expect(screen.getByText('A heist.')).toBeTruthy();

    // Sources: count, the active card, and the collapsed alternate.
    expect(screen.getByText('Play from')).toBeTruthy();
    expect(screen.getByText('alpha.tv')).toBeTruthy();
    expect(screen.queryByText('beta.tv')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /switch source/i }));
    expect(screen.getByText('beta.tv')).toBeTruthy();

    // Play opens the player over the page.
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(await screen.findByRole('dialog', { name: 'Heat' })).toBeTruthy();
    await waitFor(() => expect(vod.buildPlaybackUrl).toHaveBeenCalled());
    expect(vod.buildPlaybackUrl.mock.calls[0].slice(0, 3)).toEqual(['movie', 101, 'mp4']);
    expect(await screen.findByText(/(^| · )direct$/)).toBeTruthy(); // the account pill: how it plays
    expect(document.querySelector('video')).toBeTruthy();
  });

  it('renders a series with seasons, episodes and sources', async () => {
    render(<VodDetail kind="series" id="s1" onBack={() => {}} onGenre={() => {}} />);

    expect(await screen.findByRole('heading', { level: 1, name: 'The Wire' })).toBeTruthy();
    expect(vod.getSeries).toHaveBeenCalledWith('s1');
    expect(screen.getByText('gamma.tv')).toBeTruthy();
    expect(await screen.findByText('The Target')).toBeTruthy();
    expect(vod.getSeriesEpisodes).toHaveBeenCalledWith('s1', { sourceId: 3 });
    expect(screen.getByText('The Detail')).toBeTruthy();

    fireEvent.click(screen.getByText('The Detail'));
    expect(await screen.findByRole('dialog', { name: /The Wire, S1:E2 · The Detail/ })).toBeTruthy();
    await waitFor(() => expect(vod.buildPlaybackUrl).toHaveBeenCalled());
    expect(vod.buildPlaybackUrl.mock.calls[0].slice(0, 3)).toEqual(['episode', 9002, 'mp4']);
  });

  it("a series' Play starts its first episode", async () => {
    render(<VodDetail kind="series" id="s1" onBack={() => {}} onGenre={() => {}} />);
    await screen.findByText('The Target');
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(vod.buildPlaybackUrl).toHaveBeenCalled());
    expect(vod.buildPlaybackUrl.mock.calls[0].slice(0, 3)).toEqual(['episode', 9001, 'mp4']);
  });

  it('plays the copy on an account that passed a stream test before one that failed', async () => {
    vod.getMovie.mockResolvedValue({ ...MOVIE, sources: [
      src({ source_id: 1, movie_stream_id: 101, source_name: 'http://dead.tv/', play_state: 'fails' }),
      src({ source_id: 2, movie_stream_id: 102, source_name: 'http://live.tv/', play_state: 'works', test_ms: 1300 }),
    ] });
    render(<VodDetail kind="movie" id="m1" onBack={() => {}} onGenre={() => {}} />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    expect(screen.getByText('live.tv')).toBeTruthy(); // the active card
    expect(screen.getByText(/plays · 1\.3 s/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(vod.buildPlaybackUrl).toHaveBeenCalled());
    expect(vod.buildPlaybackUrl.mock.calls[0][1]).toBe(102);
  });

  it('Resume starts where you stopped, and pausing saves the position', async () => {
    vod.getProgress.mockResolvedValue({ position_s: 1800, duration_s: 6000, finished: false });
    render(<VodDetail kind="movie" id="m1" onBack={() => {}} onGenre={() => {}} />);
    const resume = await screen.findByRole('button', { name: /Resume · 1h 10m left/ });
    expect(screen.getByRole('button', { name: 'Play from start' })).toBeTruthy();
    fireEvent.click(resume);
    await waitFor(() => expect(document.querySelector('video')).toBeTruthy());
    const video = document.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 6000, configurable: true });
    fireEvent(video, new Event('loadedmetadata'));
    expect(video.currentTime).toBe(1800); // a direct file seeks to the saved spot
    fireEvent(video, new Event('seeked')); // the browser says the jump landed
    video.currentTime = 1900;
    fireEvent(video, new Event('pause'));
    expect(vod.saveProgress).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'm1', position: 1900, duration: 6000, title: 'Heat' }));
  });

  it('Resume finds the saved episode on another account by season and number, and starts at the saved spot', async () => {
    // Saved from an account whose episode ids differ (9555 isn't on this one): S1 E2 at 20 minutes.
    vod.getProgress.mockResolvedValue({ episode_id: '9555', season: 1, episode: 2, position_s: 1200, duration_s: 3500, finished: false });
    render(<VodDetail kind="series" id="s1" resume autoPlay onBack={() => {}} onGenre={() => {}} />);
    await waitFor(() => expect(vod.buildPlaybackUrl).toHaveBeenCalled());
    expect(vod.buildPlaybackUrl.mock.calls[0].slice(0, 3)).toEqual(['episode', 9002, 'mp4']);
    await waitFor(() => expect(document.querySelector('video')).toBeTruthy());
    const video = document.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 3500, configurable: true });
    fireEvent(video, new Event('loadedmetadata'));
    expect(video.currentTime).toBe(1200);
  });

  it('My List adds the title', async () => {
    render(<VodDetail kind="movie" id="m1" onBack={() => {}} onGenre={() => {}} />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    const btn = screen.getByRole('button', { name: 'My List' });
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(btn);
    expect(vod.setListed).toHaveBeenCalledWith('m1', true);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
  });

  it('picks a working copy that plays as-is (MP4), fastest first, and switches copies when one fails mid-film', async () => {
    vod.getMovie.mockResolvedValue({ ...MOVIE, sources: [
      src({ source_id: 50, movie_stream_id: 9551, source_name: 'http://lordstreams.live/', container_extension: 'mp4', play_state: 'works', test_ms: 4108 }),
      src({ source_id: 252, movie_stream_id: 6269488, source_name: 'http://pinkponyclub.online/', container_extension: 'mkv', play_state: 'works', test_ms: 1483 }),
      src({ source_id: 314, movie_stream_id: 4347569, source_name: 'http://proxpanel.cc/', container_extension: 'mp4', play_state: 'works', test_ms: 3836 }),
      src({ source_id: 52, movie_stream_id: 1201925, source_name: 'http://dead.tv/', play_state: 'fails' }),
    ] });
    render(<VodDetail kind="movie" id="m1" onBack={() => {}} onGenre={() => {}} />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    // Every copy on an account that plays is listed, not hidden behind a toggle.
    expect(screen.getByText('lordstreams.live')).toBeTruthy();
    expect(screen.getByText('proxpanel.cc')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(vod.buildPlaybackUrl).toHaveBeenCalled());
    expect(vod.buildPlaybackUrl.mock.calls[0][1]).toBe(4347569); // the faster MP4 (3.8 s); an MKV may need converting, which can't seek
    await waitFor(() => expect(document.querySelector('video')).toBeTruthy());
    const video = document.querySelector('video');
    video.currentTime = 600;
    fireEvent(video, new Event('error'));
    expect(await screen.findByText(/proxpanel\.cc failed; switched to lordstreams\.live/)).toBeTruthy();
    await waitFor(() => expect(vod.buildPlaybackUrl.mock.calls.at(-1)[1]).toBe(9551)); // the other MP4 next; never the failing account
  });

  it('plays from an account with a free connection slot over one full with other people', async () => {
    vod.getMovie.mockResolvedValue({ ...MOVIE, sources: [
      src({ source_id: 314, movie_stream_id: 4347569, source_name: 'http://proxpanel.cc/', play_state: 'works', test_ms: 1000 }),
      src({ source_id: 252, movie_stream_id: 6269488, source_name: 'http://pinkponyclub.online/', play_state: 'works', test_ms: 3000 }),
    ] });
    vod.getSlots.mockResolvedValue({ 314: { active: 2, max: 2, state: 'full' }, 252: { active: 0, max: 2, state: 'free' } });
    render(<VodDetail kind="movie" id="m1" onBack={() => {}} onGenre={() => {}} />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    expect(await screen.findByText('full 2/2')).toBeTruthy();
    expect(screen.getByText('2 free')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(vod.buildPlaybackUrl).toHaveBeenCalled());
    expect(vod.buildPlaybackUrl.mock.calls[0][1]).toBe(6269488); // the free account, though slower to start
  });

  it("a slow answer for an earlier copy doesn't replace the copy picked after it", async () => {
    vod.getMovie.mockResolvedValue({ ...MOVIE, sources: [
      src({ source_id: 314, movie_stream_id: 4347569, source_name: 'http://proxpanel.cc/', container_extension: 'mp4', play_state: 'works', test_ms: 1000 }),
      src({ source_id: 50, movie_stream_id: 9551, source_name: 'http://lordstreams.live/', container_extension: 'mp4', play_state: 'works', test_ms: 3000 }),
    ] });
    let releaseFirst;
    vod.buildPlaybackUrl.mockImplementation((k, id) => (id === 4347569
      ? new Promise((r) => { releaseFirst = () => r({ url: `/api/vod-stream/${k}/${id}?probed`, tier: 'direct', probe: {} }); })
      : Promise.resolve({ url: `/api/vod-stream/${k}/${id}?probed`, tier: 'direct', probe: {} })));
    render(<VodDetail kind="movie" id="m1" onBack={() => {}} onGenre={() => {}} />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    await waitFor(() => expect(vod.buildPlaybackUrl).toHaveBeenCalledTimes(1));
    // Switched by hand in the player's Copies panel.
    fireEvent.click(await screen.findByRole('button', { name: 'Copies and episodes' }));
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Copies and episodes' })).getByText('lordstreams.live').closest('button'));
    await waitFor(() => expect(vod.buildPlaybackUrl).toHaveBeenCalledTimes(2));
    await act(async () => { releaseFirst(); });
    await waitFor(() => expect([...document.querySelectorAll('video')].some((v) => v.src.includes('/9551?probed'))).toBe(true));
    expect([...document.querySelectorAll('video')].some((v) => v.src.includes('/4347569?probed'))).toBe(false);
  });

  it('changing quality mid-film carries on from where it was', async () => {
    vod.buildPlaybackUrl.mockImplementation(async (k, id, ext, tier, opts) => ({ url: `/api/vod-stream/transmux/${k}/${id}?h=${opts?.height || 0}`, tier: 'transmux', probe: { height: 1080, duration_s: 6000 } }));
    render(<VodDetail kind="movie" id="m1" onBack={() => {}} onGenre={() => {}} />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    const withH = (h) => [...document.querySelectorAll('video')].find((x) => x.src.includes(`h=${h}`));
    await waitFor(() => expect(withH(0)).toBeTruthy());
    const v = withH(0);
    fireEvent(v, new Event('playing')); // the probed copy takes over from the first guess
    v.currentTime = 2400;
    fireEvent(v, new Event('timeupdate'));
    fireEvent.click(screen.getByRole('button', { name: 'Copies and episodes' }));
    fireEvent.click(screen.getByTitle(/Pick output quality/));
    fireEvent.click(screen.getByRole('button', { name: /480p/ }));
    await waitFor(() => expect(withH(480)).toBeTruthy());
    expect(withH(480).src).toContain('t=2398');
  });

  it('opened to resume, it waits for where you stopped instead of starting from 0', async () => {
    let answer;
    vod.getProgress.mockReturnValue(new Promise((r) => { answer = r; }));
    render(<VodDetail kind="movie" id="m1" resume onBack={() => {}} onGenre={() => {}} />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    await new Promise((r) => setTimeout(r, 50));
    expect(vod.buildPlaybackUrl).not.toHaveBeenCalled();
    await act(async () => { answer({ position_s: 1800, duration_s: 6000, finished: false }); });
    await waitFor(() => expect(document.querySelector('video')).toBeTruthy());
    const video = document.querySelector('video');
    Object.defineProperty(video, 'duration', { value: 6000, configurable: true });
    fireEvent(video, new Event('loadedmetadata'));
    expect(video.currentTime).toBe(1800);
  });
});
