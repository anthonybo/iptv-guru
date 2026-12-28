// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Movies & TV (2026-11-25): the billboard home, its rows, See all and search
// into the grid, "Show them anyway", Continue Watching. vodService is mocked.

const vod = vi.hoisted(() => ({
  getHome: vi.fn(),
  getMovies: vi.fn(),
  getSeriesList: vi.fn(),
  getGenres: vi.fn(),
  getCategories: vi.fn(),
  clearProgress: vi.fn(),
}));
vi.mock('../../services/vodService', () => ({ default: vod }));
const posterRenders = vi.hoisted(() => ({ n: 0 }));
vi.mock('./PosterFallback', () => ({ default: () => { posterRenders.n += 1; return null; } }));
vi.mock('./VodDetail', () => ({ default: (p) => <div>detail {p.kind} {p.id}{p.autoPlay ? ' autoplay' : ''}{p.resume ? ' resume' : ''}</div> }));

// eslint-disable-next-line import/first
import VodPage from './VodPage';
// eslint-disable-next-line import/first
import { DetailSkeleton } from './home/Skeletons';
// eslint-disable-next-line import/first
import { forgetLastHome } from './home/VodHome';

const t = (id, title, over = {}) => ({ id, kind: 'movie', title, year: 2024, poster_url: `http://p/${id}.jpg`, working: 3, ...over });
const HOME = {
  continue: [{ id: 's:7', kind: 'series', title: 'Euphoria · S2 E4', position_s: 1860, duration_s: 3480, still_url: 'http://s/e.jpg' }],
  list: [],
  rows: [
    { key: 'new-movie', title: 'New movies on your accounts', see: { kind: 'movie', sort: 'recent' },
      items: [t('m:1', 'Heat', { backdrop_url: 'http://b/heat.jpg', overview: 'A heist.' }), t('m:2', 'Dune', { backdrop_url: 'http://b/dune.jpg', overview: 'Spice.' }), t('m:3', 'Alien'), t('m:4', 'Up')] },
    { key: 'genre-movie-Horror', title: 'Horror movies', see: { kind: 'movie', genre: 'Horror' }, items: [t('m:5', 'It'), t('m:6', 'Us'), t('m:7', 'Nope'), t('m:8', 'Saw')] },
  ],
};

beforeEach(() => {
  window.scrollTo = vi.fn(); // jsdom has none; the page resets scroll on every view change
  vod.getHome.mockResolvedValue(HOME);
  vod.getGenres.mockResolvedValue({ genres: [{ genre: 'Horror', count: 2846 }, { genre: 'Action', count: 4737 }] });
  vod.getCategories.mockResolvedValue({ categories: [] });
  vod.getMovies.mockResolvedValue({ movies: [t('m:9', 'The Batman')], hasMore: false, nextCursor: null, hidden: 108 });
  vod.clearProgress.mockResolvedValue();
});
afterEach(() => { cleanup(); forgetLastHome(); vi.clearAllMocks(); vi.useRealTimers(); window.history.replaceState(null, '', '/movies'); });

describe('Movies & TV', () => {
  it('home: the billboard starts on a title with a backdrop and follows the pointer', async () => {
    render(<VodPage kind="movie" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Heat' })).toBeTruthy();
    expect(screen.getByText('A heist.')).toBeTruthy();
    expect(vod.getHome).toHaveBeenCalledWith('movie', expect.anything());
    fireEvent.mouseEnter(screen.getByTitle('Dune (2024)'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune' })).toBeTruthy(); // after the pointer settles
    expect(screen.getByText('Spice.')).toBeTruthy();
  });

  it('coming back to a section draws its last rows at once, then refreshes them', async () => {
    const first = render(<VodPage kind="movie" />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    first.unmount();
    vod.getHome.mockReturnValue(new Promise(() => {})); // the refresh never answers
    render(<VodPage kind="movie" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Heat' })).toBeTruthy();
    expect(screen.queryByLabelText('Loading rows')).toBeNull();
    expect(vod.getHome).toHaveBeenCalledTimes(2);
  });

  it('home: the billboard Play opens the title to play; Continue Watching resumes; × removes', async () => {
    render(<VodPage kind="movie" />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Euphoria · S2 E4 from Continue Watching' }));
    expect(vod.clearProgress).toHaveBeenCalledWith('s:7');
    expect(screen.queryByText(/Euphoria · S2 E4/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(screen.getByText('detail movie m:1 autoplay')).toBeTruthy();
  });

  it('See all opens the grid with that row\'s filter; a filter chip clears it', async () => {
    render(<VodPage kind="movie" />);
    await screen.findByText('Horror movies');
    const heading = screen.getByText('Horror movies').closest('h2');
    fireEvent.click(within(heading).getByRole('button', { name: /See all/ }));
    await waitFor(() => expect(vod.getMovies).toHaveBeenCalledWith(expect.objectContaining({ genre: 'Horror' })));
    expect((await screen.findAllByText('The Batman')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Horror' }));
    await waitFor(() => expect(vod.getMovies).toHaveBeenLastCalledWith(expect.objectContaining({ genre: null })));
  });

  it('search opens the grid of titles that play, and offers the rest', async () => {
    render(<VodPage kind="movie" />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    fireEvent.change(screen.getByLabelText('Search movies and TV shows'), { target: { value: 'batman' } });
    await waitFor(() => expect(vod.getMovies).toHaveBeenCalledWith(expect.objectContaining({ search: 'batman' })));
    expect(await screen.findByText('“batman”')).toBeTruthy();
    expect(await screen.findByText(/108 more matches only exist on accounts that failed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show them anyway' }));
    await waitFor(() => expect(vod.getMovies).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'batman', all: true })));
    expect(await screen.findByText(/Showing everything/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search movies and TV shows'), { target: { value: '' } });
    expect(await screen.findByRole('heading', { level: 1, name: 'Heat' })).toBeTruthy(); // back home
  });

  it('the sections switch what the home page loads', async () => {
    render(<VodPage kind="movie" />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Home' })); });
    await waitFor(() => expect(vod.getHome).toHaveBeenLastCalledWith('all', expect.anything()));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'TV shows' })); });
    await waitFor(() => expect(vod.getHome).toHaveBeenLastCalledWith('series', expect.anything()));
  });

  it('addresses: opening a title, a row and a search write the address; Back returns', async () => {
    window.history.replaceState(null, '', '/movies');
    render(<VodPage kind="movie" />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    fireEvent.click(screen.getByTitle('Dune (2024)'));
    expect(window.location.pathname).toBe('/movies/title/m%3A2');
    await act(async () => { window.history.back(); await new Promise((r) => setTimeout(r, 30)); });
    expect(await screen.findByRole('heading', { level: 1, name: 'Heat' })).toBeTruthy();
    expect(window.location.pathname).toBe('/movies');
    fireEvent.change(screen.getByLabelText('Search movies and TV shows'), { target: { value: 'batman' } });
    await waitFor(() => expect(window.location.search).toContain('q=batman'));
    expect(window.location.pathname).toBe('/movies/browse');
  });

  it('a refresh lands on the same view: a title that was playing resumes; a grid keeps its filters', async () => {
    window.history.replaceState(null, '', '/movies/title/m%3A2?play=1');
    render(<React.StrictMode><VodPage kind="movie" /></React.StrictMode>);
    expect(screen.getByText('detail movie m:2 resume')).toBeTruthy();
    cleanup();
    window.history.replaceState(null, '', '/movies/browse?kind=movie&genre=Horror&q=it');
    render(<React.StrictMode><VodPage kind="movie" /></React.StrictMode>); // as the app runs it: mount effects twice
    expect(window.location.pathname + window.location.search).toBe('/movies/browse?kind=movie&q=it&genre=Horror');
    await waitFor(() => expect(vod.getMovies).toHaveBeenCalledWith(expect.objectContaining({ genre: 'Horror', search: 'it' })));
    expect(screen.getByLabelText('Search movies and TV shows').value).toBe('it');
  });

  it('while the rows load, the billboard and rows are drawn as loading shapes, and it says why if it takes a while', async () => {
    vi.useFakeTimers();
    let release;
    vod.getHome.mockReturnValue(new Promise((r) => { release = r; }));
    render(<VodPage kind="series" />);
    expect(screen.getByLabelText('Loading rows').getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByRole('status')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(4100); });
    expect(screen.getByRole('status').textContent).toMatch(/first time takes a little while/);
    await act(async () => { release(HOME); });
    vi.useRealTimers();
    expect(await screen.findByRole('heading', { level: 1, name: 'Heat' })).toBeTruthy();
    expect(screen.queryByLabelText('Loading rows')).toBeNull();
  });

  it('Cop shows: See all opens the grid filtered to the collection, with its chip and address', async () => {
    const cops = { key: 'col-series-cops', title: 'Cop shows', note: 'Patrols, troopers, body cams and jails', see: { kind: 'series', collection: 'cops', sort: 'popular' },
      items: [t('s:1', 'Live PD', { kind: 'series' }), t('s:2', 'Cops', { kind: 'series' }), t('s:3', 'On Patrol: Live', { kind: 'series' }), t('s:4', 'Alaska State Troopers', { kind: 'series' })] };
    vod.getHome.mockResolvedValue({ ...HOME, rows: [HOME.rows[0], cops] });
    vod.getSeriesList.mockResolvedValue({ series: [t('s:1', 'Live PD', { kind: 'series' })], hasMore: false, nextCursor: null });
    render(<VodPage kind="series" />);
    await screen.findByText('Cop shows');
    fireEvent.click(within(screen.getByText('Cop shows').closest('h2')).getByRole('button', { name: /See all/ }));
    await waitFor(() => expect(vod.getSeriesList).toHaveBeenCalledWith(expect.objectContaining({ collection: 'cops' })));
    expect(window.location.search).toContain('collection=cops');
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Cop shows' }));
    await waitFor(() => expect(vod.getSeriesList).toHaveBeenLastCalledWith(expect.objectContaining({ collection: null })));
  });

  it('a title page draws what the poster knew while the rest loads', () => {
    render(<DetailSkeleton peek={{ title: 'Live PD', year: 2016, backdrop_url: 'http://b/l.jpg' }} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Live PD' })).toBeTruthy();
    expect(screen.getByLabelText('Loading Live PD').getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText('Finding copies that play…')).toBeTruthy();
  });

  it('Back from Movies to a TV show address shows that show, and keeps its address', async () => {
    window.history.replaceState(null, '', '/series/title/s%3A5');
    const { rerender } = render(<VodPage kind="series" />);
    expect(screen.getByText('detail series s:5')).toBeTruthy();
    window.history.pushState(null, '', '/movies'); // the sidebar's Movies
    rerender(<VodPage kind="movie" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Heat' })).toBeTruthy();
    window.history.replaceState(null, '', '/series/title/s%3A5'); // as Back leaves it
    rerender(<VodPage kind="series" />);
    expect(screen.getByText('detail series s:5')).toBeTruthy();
    expect(window.location.pathname).toBe('/series/title/s%3A5');
  });

  it('pointing at a poster changes the billboard without re-rendering every poster', async () => {
    render(<VodPage kind="movie" />);
    await screen.findByRole('heading', { level: 1, name: 'Heat' });
    const before = posterRenders.n;
    fireEvent.mouseEnter(screen.getByTitle('Dune (2024)'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Dune' })).toBeTruthy();
    expect(posterRenders.n - before).toBe(0);
  });
});
