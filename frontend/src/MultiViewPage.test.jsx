// @vitest-environment jsdom
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The wall with the real grid, rail, drawers and hooks. Only the player (no streams in a test), the
// drawer bodies (each has its own test file) and the server are stand-ins.
const h = vi.hoisted(() => ({
  props: {}, playerRenders: [], playerMounts: [], toast: null,
  stub: (name) => async (original) => {
    const R = await import('react');
    return { ...(await original()), default: (p) => { h.props[name] = p; return p.isOpen === false ? null : R.createElement('div', { 'data-body': name }); } };
  },
}));
vi.mock('./contexts/AppContext', () => ({
  useAppContext: () => {
    const [isTheatreMode, setIsTheatreMode] = useState(false);
    const [showSidebar, setShowSidebar] = useState(true);
    return { isTheatreMode, setIsTheatreMode, showSidebar, setShowSidebar };
  },
}));
vi.mock('./components/Toast', () => ({ showToast: (...a) => h.toast(...a) }));
// axios would reach a real server on localhost:3000 from jsdom.
vi.mock('./utils/apiClient', () => {
  const call = async (url) => ({ data: url === '/youtube/favorites' ? { favorites: [{ id: 4, channelId: 'UC9', name: 'NASA', channelUrl: 'http://nasa', position: 2 }] } : {} });
  return { default: { get: vi.fn(call), post: vi.fn(call), delete: vi.fn(call), patch: vi.fn(call) } };
});
vi.mock('./IPTVPlayer', async () => {
  const R = await import('react');
  return {
    default: (p) => {
      h.playerRenders.push(p.selectedChannel.id);
      R.useEffect(() => { h.playerMounts.push(p.selectedChannel.id); }, []);
      return R.createElement('video', { 'data-player': p.selectedChannel.id, 'data-muted': String(p.muted) });
    },
  };
});
vi.mock('./components/MultiView/LineupShelf', h.stub('shelf'));
vi.mock('./components/MultiView/MultiViewTopBar', h.stub('topBar'));
vi.mock('./components/MultiView/ChannelPickerModal', h.stub('search'));
vi.mock('./components/MultiView/TrendingModal', h.stub('trending'));
vi.mock('./components/MultiView/AllGamesModal', h.stub('allgames'));
vi.mock('./components/MultiView/StreamFeedsDrawer', h.stub('feeds'));
vi.mock('./components/MultiView/BreakingModal', h.stub('breaking'));
vi.mock('./components/MultiView/YouTubeModal', h.stub('youtube'));
vi.mock('./components/MultiView/BroadcasterCoverageModal', h.stub('coverage'));
vi.mock('./components/MultiView/BlacklistModal', h.stub('blacklist'));
vi.mock('./components/MultiView/SettingsModal', h.stub('settings'));
vi.mock('./components/MultiView/FavoritesPanel', h.stub('favorites'));
vi.mock('./components/MultiView/LayoutPanel', h.stub('layout'));
vi.mock('./components/MultiView/OPLiveFeedPanel', h.stub('chatter'));
vi.mock('./components/LiveScoresTicker', h.stub('ticker'));
import apiClient from './utils/apiClient';
import MultiViewPage from './MultiViewPage';

const A = { id: 'xtream_1', sourceId: 5, name: 'Reelz', url: 'http://a', sourceType: 'xtream', muted: false };
const B = { id: 'xtream_2', sourceId: 6, name: 'ESPN', url: 'http://b', sourceType: 'xtream', searchQuery: 'espn' };
const FAV = { id: 9, sourceId: 5, channelId: 'xtream_9', name: 'CNN', url: 'http://c', logo: 'l', sourceType: 'xtream', sourceUrl: 'http://s', sourceUsername: 'u', sourceName: 'Main', position: 0 };
const GAME = { event_id: 'e1', away_team: 'Kings', home_team: 'Ducks', broadcasts: ['ESPN+', 'TNT'] };

let wall, calls, searchReply, refreshReply, posts;
const lines = (...objs) => new Response(objs.map((o) => JSON.stringify(o)).join('\n') + '\n', { status: 200 });
const json = (o) => new Response(JSON.stringify(o), { status: 200 });

beforeEach(() => {
  vi.clearAllMocks();
  wall = [A, B]; calls = []; posts = [];
  Object.assign(h, { props: {}, playerRenders: [], playerMounts: [], toast: vi.fn() });
  searchReply = () => lines({ type: 'done', success: false, message: 'none' });
  refreshReply = () => lines({ refreshed: 0 });
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem('auth_token', 'tok');
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('EventSource', class { close() {} });
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), method, body, headers: init.headers });
    if (url === '/api/multiview' && method === 'GET') return json({ success: true, streams: wall });
    if (url === '/api/multiview' && method === 'POST') { posts.push(body.channel); wall = [...wall, body.channel]; return json({ success: true }); }
    if (url === '/api/multiview' && method === 'DELETE') { wall = []; return json({ success: true }); }
    if (url === '/api/favorites') return json({ success: true, favorites: [FAV], folders: [{ id: 3, name: 'News', position: 1 }] });
    if (url === '/api/live-events/blacklist') return json({ success: true, channels: ['Bad'], blacklist: ['Bad'] });
    if (String(url).startsWith('/api/live-events/today')) return json({ success: true, events: [GAME] });
    if (url === '/api/live-events/search-channel') return searchReply(body);
    if (url === '/api/live-events/event-listings/refresh-for-event') return refreshReply(body);
    if (url === '/api/live-events/channel-candidates') return json({ success: true, candidates: [{ id: 'c1' }] });
    return json({ success: true });
  }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const mount = async () => {
  const view = render(<MultiViewPage sessionId="sess" />);
  await waitFor(() => expect(tile('5_xtream_1')).toBeTruthy());
  await waitFor(() => expect(h.props.topBar.favorites.length).toBeGreaterThan(0));
  return view;
};
const tile = (key) => document.querySelector(`[data-tile="${key}"]`);
const video = (id) => document.querySelector(`[data-player="${id}"]`);
const rail = (name) => fireEvent.click(within(screen.getByLabelText('Multi-view controls')).getByLabelText(name));
const drawer = (title) => screen.getByLabelText(title, { selector: '[aria-hidden]' });
const reload = () => act(async () => { window.dispatchEvent(new Event('multiviewUpdate')); await new Promise((r) => setTimeout(r, 0)); });
const toasts = () => h.toast.mock.calls.map((c) => [c[0], c[1]]);

describe('tiles', () => {
  it('keeps a playing tile\'s video element while other tiles, drawers and settings change', async () => {
    await mount();
    const first = tile('5_xtream_1'), v = video('xtream_1');
    const same = () => { expect(tile('5_xtream_1')).toBe(first); expect(video('xtream_1')).toBe(v); };

    wall = [A, B, { ...B, id: 'xtream_3', name: 'TNT' }];          // a tile is added
    await reload();
    expect(video('xtream_3')).toBeTruthy(); same();
    rail('Trending now'); same();                                    // a drawer opens over the wall
    act(() => h.props.trending.onStatusChange({ kind: 'working', text: 'x' })); same();
    rail('Layout');                                                  // the layout changes
    act(() => h.props.layout.onLayoutChange('featured-left')); same();
    const muteCalls = () => calls.filter((c) => c.url.endsWith('/mute'));
    fireEvent.click(within(tile('6_xtream_2')).getAllByTitle(/^(un)?mute$/i)[0]);  // another tile is unmuted
    await waitFor(() => expect(muteCalls()).toHaveLength(1));
    expect(muteCalls()[0]).toMatchObject({ url: expect.stringMatching(/^\/api\/multiview\/xtream_2_?\/6\/mute$/), method: 'PATCH', body: { muted: false } });
    expect(video('xtream_2').dataset.muted).toBe('false'); same();
    rail('Theatre mode'); same();                                    // all the chrome goes away
    fireEvent.click(screen.getByTitle('Exit theatre mode')); same();
    expect(h.playerMounts.filter((id) => id === 'xtream_1')).toHaveLength(1);
  });

  it('does not redraw playing tiles when something else on the page changes', async () => {
    await mount();
    await reload();
    h.playerRenders.length = 0;
    rail('Trending now');
    act(() => h.props.trending.onStatusChange({ kind: 'working', text: 'x' }));
    act(() => h.props.trending.onStatusChange({ kind: 'done', text: 'y' }));
    rail('Layout');
    expect(h.playerRenders).toEqual([]);
    // A change to one tile redraws that one only, and its buttons act on the present state.
    const mute = () => fireEvent.click(within(tile('6_xtream_2')).getAllByTitle(/^(un)?mute$/i)[0]);
    const was = video('xtream_2').dataset.muted;
    mute();
    expect(video('xtream_2').dataset.muted).not.toBe(was);
    mute();
    expect(video('xtream_2').dataset.muted).toBe(was);
  });

  it('keeps parked tiles parked after a reload', async () => {
    localStorage.setItem('multiview_minimized', JSON.stringify(['6_xtream_2']));
    await mount();
    expect(screen.getByText('Parked · 1')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('multiview_minimized'))).toEqual(['6_xtream_2']);
  });

  it('removes one tile and leaves the other playing', async () => {
    await mount();
    const v = video('xtream_1');
    wall = [A];
    await reload();
    expect(tile('6_xtream_2')).toBeNull();
    expect(video('xtream_1')).toBe(v);
  });

  it('parks a tile without restarting it, and forgets it once the tile is removed', async () => {
    await mount();
    const parked = () => JSON.parse(localStorage.getItem('multiview_minimized'));
    fireEvent.click(within(tile('6_xtream_2')).getAllByTitle(/^Minimize to tray/)[0]);
    expect(parked()).toEqual(['6_xtream_2']);
    expect(screen.getByText('Parked · 1')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Remove "ESPN"'));
    expect(parked()).toEqual([]);
    expect(h.playerMounts.filter((id) => id === 'xtream_1')).toHaveLength(1);
  });

  it('asks before clearing the wall', async () => {
    await mount();
    rail('Clear all');
    expect(screen.getByText('Are you sure you want to remove all 2 streams from Multi-View?')).toBeTruthy();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByText('Clear All'));
    expect(tile('5_xtream_1')).toBeNull();
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/multiview')).toBe(true));
  });
});

describe('drawers', () => {
  const DRAWERS = [
    ['Search channel (/)', null, null],
    ['Open picker (⌘K)', 'search', 'Search', 540], ['Trending now', 'trending', 'Trending', 460],
    ['All games today', 'allgames', "Today's Slate", 560], ['Breaking events', 'breaking', 'Breaking', 500],
    ['YouTube channel', 'youtube', 'YouTube', 480], ['Broadcaster coverage', 'coverage', 'Broadcaster Coverage', 560],
    ['Blacklist', 'blacklist', 'Blacklist', 380], ['Settings', 'settings', 'Multi-View Settings', 580],
    ['Favorites', 'favorites', 'Favorites', 340], ['Layout', 'layout', 'Layout', 340],
  ];
  it('opens each one from the rail, docks the one before it, and closes it', async () => {
    await mount();
    const opened = DRAWERS.filter((d) => d[1]);
    for (const [label, body, title, width] of opened) {
      const btn = [...document.querySelectorAll('[aria-label="Multi-view controls"] button')].find((b) => b.getAttribute('aria-label').startsWith(label));
      expect(btn, label).toBeTruthy();
      fireEvent.click(btn);
      const d = drawer(title);
      expect(d.getAttribute('aria-hidden'), title).toBe('false');
      expect(d.style.width || d.getAttribute('style'), title).toContain(String(width));
      expect(d.querySelector(`[data-body="${body}"]`), title).toBeTruthy();
      expect(document.querySelectorAll('[role][aria-hidden="false"][style*="width"]').length).toBe(1);
    }
    // Everything but the last is docked and still mounted.
    const dock = screen.getByLabelText('Docked panels');
    expect(dock.querySelectorAll('button[title^="Restore"]')).toHaveLength(opened.length - 1);
    expect([...dock.querySelectorAll('button[title^="Restore"]')].map((b) => b.title)).toEqual(expect.arrayContaining(
      ['Restore Blacklist · 1 entries', 'Restore Favorites · 1 saved'].map((t) => expect.stringContaining(t.split(' · ')[0]))));
    fireEvent.click(within(drawer('Layout')).getAllByLabelText('Close')[0]);
    expect(document.querySelector('[data-body="layout"]')).toBeNull();
    fireEvent.click(dock.querySelector('button[title^="Restore Trending"]'));
    expect(drawer('Trending').getAttribute('aria-hidden')).toBe('false');
    act(() => h.props.trending.onAfterPick());
    expect(drawer('Trending').getAttribute('aria-hidden')).toBe('true');
  });

  it('gives drawer bodies the same callbacks on every render, so a page update does not redraw them', async () => {
    await mount();
    ['Trending now', 'Open picker', 'Broadcaster coverage'].forEach((l) => fireEvent.click(
      [...document.querySelectorAll('[aria-label="Multi-view controls"] button')].find((b) => b.getAttribute('aria-label').startsWith(l))));
    const before = { t: h.props.trending, s: h.props.search, c: h.props.coverage };
    act(() => h.props.topBar.setSearchQuery('abc'));
    expect(h.props.topBar.searchQuery).toBe('abc');
    expect(h.props.trending.onAfterPick).toBe(before.t.onAfterPick);
    expect(h.props.trending.onStatusChange).toBe(before.t.onStatusChange);
    expect(h.props.search.onStatusChange).toBe(before.s.onStatusChange);
    expect(h.props.coverage.onStatusChange).toBe(before.c.onStatusChange);
  });

  it('theatre mode closes them all', async () => {
    await mount();
    rail('Trending now'); rail('Theatre mode');
    expect(document.querySelector('[data-body]')).toBeNull();
    fireEvent.click(screen.getByTitle('Exit theatre mode'));
    expect(document.querySelector('[data-body="trending"]')).toBeNull();
    expect(document.querySelector('[data-body="shelf"]')).toBeTruthy();
  });

  it('a top-bar search asks the server and shows the picker, also when it was docked', async () => {
    await mount();
    act(() => { h.props.topBar.setSearchQuery(' reelz '); });
    const preventDefault = vi.fn();
    await act(async () => { h.props.topBar.onSearchChannel({ preventDefault }); });
    expect(preventDefault).toHaveBeenCalled();
    expect(h.props.topBar.searchQuery).toBe('');
    const req = calls.find((c) => c.url === '/api/live-events/channel-candidates');
    expect(req.body).toEqual({ query: 'reelz', excludeSourceIds: [], excludeChannels: [{ sourceId: 5, channelId: 'xtream_1' }, { sourceId: 6, channelId: 'xtream_2' }], limit: 300 });
    await waitFor(() => expect(h.props.search.candidates).toEqual([{ id: 'c1' }]));
    fireEvent.click(within(drawer('Search')).getAllByLabelText('Minimize')[0]);
    expect(drawer('Search').getAttribute('aria-hidden')).toBe('true');
    await act(async () => { h.props.search.onSearch('nhl'); });
    expect(drawer('Search').getAttribute('aria-hidden')).toBe('false');
    expect(h.props.search.onAfterPick).toBeUndefined();   // the picker stays open after a pick
    act(() => { h.props.topBar.setSearchQuery('x'); });
    const n = calls.length;
    act(() => h.props.topBar.onSearchChannel());          // one letter: nothing happens
    expect(calls.length).toBe(n);
  });
});

describe('adding channels', () => {
  it('plays a favorite, and says so when it is already on screen', async () => {
    await mount();
    let ok;
    await act(async () => { ok = await h.props.topBar.onPlayFavorite(FAV); });
    expect(ok).toBe(true);
    expect(posts).toEqual([{ id: 'xtream_9', sourceId: 5, name: 'CNN', logo: 'l', url: 'http://c', sourceType: 'xtream', sourceUrl: 'http://s', sourceUsername: 'u', sourceName: 'Main', searchQuery: 'CNN' }]);
    await waitFor(() => expect(video('xtream_9')).toBeTruthy());
    expect(calls.some((c) => c.url === '/api/favorites/9/played')).toBe(true);
    await act(async () => { ok = await h.props.shelf.onPlayFavorite(FAV); });
    expect(ok).toBe(false);
    expect(posts).toHaveLength(1);
    expect(toasts()).toEqual([['Added "CNN" to Multi-View', 'success'], ['"CNN" is already on screen', 'info']]);
  });

  it('adds a Breaking pick directly when it is resolved, and searches by name when it is not', async () => {
    await mount();
    rail('Breaking events');
    await act(async () => { await h.props.breaking.onPick({ id: 'k1', sourceId: 7, name: 'KTLA', url: 'http://k', searchQuery: 'KTLA' }); });
    expect(posts).toEqual([{ id: 'k1', name: 'KTLA', url: 'http://k', sourceId: 7, searchQuery: 'KTLA' }]);
    let r;
    await act(async () => { r = await h.props.breaking.onPick({ id: null, sourceId: null, name: 'KCAL' }); });
    expect(r).toBe(false);
    expect(calls.find((c) => c.url === '/api/live-events/search-channel').body).toMatchObject({ query: 'KCAL', mode: 'brand' });
    await act(async () => { r = await h.props.breaking.onPick({}); });
    expect(r).toBe(false);
    expect(posts).toHaveLength(1);
    await act(async () => { r = await h.props.breaking.onPick({ ...A }); });
    expect(toasts().at(-1)).toEqual(['"Reelz" is already on screen', 'info']);
  });

  it('adds a YouTube channel once', async () => {
    await mount();
    rail('YouTube channel');
    const yt = { id: 'UC1', sourceId: 0, sourceType: 'youtube', name: 'Lofi', url: 'http://y' };
    let r;
    await act(async () => { r = await h.props.youtube.onPick(yt); });
    expect(r).toBe(true);
    expect(posts[0]).toMatchObject({ id: 'UC1', sourceType: 'youtube', name: 'Lofi' });
    await waitFor(() => expect(video('UC1')).toBeTruthy());
    await act(async () => { r = await h.props.youtube.onPick(yt); });
    expect(r).toBe(false);
    expect(posts).toHaveLength(1);
  });

  it('Trending, broadcaster chips and Coverage run a brand search', async () => {
    await mount();
    rail('Trending now'); rail('All games today'); rail('Broadcaster coverage');
    await act(async () => {
      await h.props.trending.onPick({ name: 'Reelz HD' });
      await h.props.allgames.onPickBroadcaster('ESPN');
      await h.props.coverage.onTestCode('TNT', undefined, ['TNT', 'TNT US']);
    });
    expect(calls.filter((c) => c.url === '/api/live-events/search-channel').map((c) => [c.body.query, c.body.mode, c.body.aliases]))
      .toEqual([['Reelz HD', 'brand', undefined], ['ESPN', 'brand', undefined], ['TNT', 'brand', ['TNT', 'TNT US']]]);
  });
});

describe('Lineup shelf Play', () => {
  const play = async (signal) => {
    const progress = [];
    let r;
    await act(async () => { r = await h.props.shelf.onPlayEvent(GAME, signal, (p) => progress.push(p)); });
    return { r, stages: progress.filter((p) => p.phase === 'stage').map((p) => p.stage + (p.retry ? ':retry' : '') + (p.via ? `:${p.via}` : '')) };
  };
  const found = { type: 'done', success: true, tested: 1, channel: { id: 'g1', sourceId: 8, name: 'Kings feed', url: 'http://g' } };

  it('stops at the first search when it finds the game', async () => {
    await mount();
    searchReply = () => lines(found);
    const { r, stages } = await play();
    expect(r).toMatchObject({ success: true, channelName: 'Kings feed' });
    expect(stages).toEqual(['search']);
    expect(posts[0]).toMatchObject({ id: 'g1', espnEventId: 'e1', espnEventName: 'Kings vs Ducks' });
  });

  it('refreshes the listings and searches again, then tries the real networks', async () => {
    await mount();
    refreshReply = () => lines({ phase: 'refreshing', done: 1 }, { refreshed: 2 });
    const { r, stages } = await play();
    expect(stages).toEqual(['search', 'refresh', 'search:retry', 'station:TNT']);   // ESPN+ is not a channel
    const refresh = calls.find((c) => c.url.endsWith('/refresh-for-event'));
    expect(refresh).toMatchObject({ method: 'POST', body: { eventId: 'e1', broadcasts: ['ESPN+', 'TNT'] }, headers: { Authorization: 'Bearer tok', Accept: 'application/x-ndjson' } });
    expect(r.success).toBe(false);
    expect(toasts().at(-1)).toEqual(['No working stream for Kings vs Ducks', 'error']);
  });

  it('skips the second search when nothing was refreshed, and takes the station when it plays', async () => {
    await mount();
    searchReply = (b) => (b.query === 'TNT' ? lines(found) : lines({ type: 'done', success: false }));
    const { r, stages } = await play();
    expect(stages).toEqual(['search', 'refresh', 'station:TNT']);
    expect(r).toEqual({ success: true, channelName: 'TNT' });
  });

  it('stops when the refresh is cancelled', async () => {
    await mount();
    refreshReply = () => { throw Object.assign(new Error('x'), { name: 'AbortError' }); };
    const { r, stages } = await play();
    expect(stages).toEqual(['search', 'refresh']);
    expect(r).toEqual({ success: false, cancelled: true });
  });
});

describe('other feeds', () => {
  const NEXT = { id: 'n1', sourceId: 7, name: ' Reelz 2 ', url: 'http://n' };
  const open = async () => {
    wall = [{ ...A, espnEventId: 'e1', espnEventName: 'Kings vs Ducks' }, B];
    await mount();
    act(() => { openFeeds(); });
  };
  // The tile's own button sits in a hover menu; find it by its label.
  const openFeeds = () => fireEvent.click(within(tile('5_xtream_1')).getAllByTitle(/feeds/i)[0]);

  it('swaps a tile to another feed and keeps the game it belongs to', async () => {
    await open();
    expect(h.props.feeds.stream.id).toBe('xtream_1');
    expect(h.props.feeds.canAdd).toBe(true);
    let ok;
    await act(async () => { ok = await h.props.feeds.onSwap(NEXT); });
    expect(ok).toBe(true);
    expect(posts.at(-1)).toMatchObject({ id: 'n1', espnEventId: 'e1', espnEventName: 'Kings vs Ducks', searchQuery: 'Reelz' });
    expect(h.props.feeds.stream).toMatchObject({ id: 'n1', espnEventId: 'e1' });
    expect(toasts().at(-1)).toEqual(['Switched to "Reelz 2"', 'success']);
  });

  it('adds a feed next to it, up to the slot limit', async () => {
    localStorage.setItem('multiview_autofill_settings', JSON.stringify({ maxSlots: 3 }));
    await open();
    let ok;
    await act(async () => { ok = await h.props.feeds.onAdd(NEXT); });
    expect(ok).toBe(true);
    await waitFor(() => expect(video('n1')).toBeTruthy());
    expect(h.props.feeds.canAdd).toBe(false);
    await act(async () => { ok = await h.props.feeds.onAdd({ ...NEXT, id: 'n2' }); });
    expect(ok).toBe(false);
    expect(posts).toHaveLength(1);
    expect(toasts().at(-1)).toEqual(['Already at max slots (3)', 'info']);
  });
});

describe('saved settings', () => {
  const saved = (k) => JSON.parse(localStorage.getItem(k));
  it('fills in defaults, and moves the old single chatter tag to a list', async () => {
    localStorage.setItem('multiview_autofill_settings', JSON.stringify({ maxSlots: 9 }));
    localStorage.setItem('multiview_social_feed', JSON.stringify({ open: true, tag: 'Kings' }));
    await mount();
    expect(saved('multiview_autofill_settings')).toEqual({
      maxSlots: 9, avoidDuplicateSources: true, avoidDuplicateEvents: true, minQuality: 0, showLiveScoresTicker: false,
      playerType: 'mpegts-player', commercialAutoSkip: false, commercialAudioFollow: false, commercialDetectAudio: true, commercialDetectLogo: true,
    });
    expect(h.props.chatter).toMatchObject({ tags: ['Kings'], width: 380 });
    act(() => h.props.chatter.onChangeTags([]));
    act(() => h.props.chatter.onResize(500));
    expect(saved('multiview_social_feed')).toMatchObject({ open: true, tags: ['OPLive'], width: 500 });
    act(() => h.props.chatter.onClose());
    expect(document.querySelector('[data-body="chatter"]')).toBeNull();
  });

  it('survives broken saved values', async () => {
    ['multiview_autofill_settings', 'multiview_social_feed', 'multiview_minimized'].forEach((k) => localStorage.setItem(k, '{'));
    await mount();
    expect(saved('multiview_autofill_settings').maxSlots).toBe(4);
    expect(saved('multiview_minimized')).toEqual([]);
  });

  it('the layout panel changes and saves the layout and the ticker', async () => {
    await mount();
    rail('Layout');
    act(() => h.props.layout.onLayoutChange('dual'));
    expect(localStorage.getItem('multiview_layout_mode')).toBe('dual');
    act(() => h.props.layout.onToggleTicker());
    expect(document.querySelector('[data-body="ticker"]')).toBeTruthy();
    expect(saved('multiview_autofill_settings').showLiveScoresTicker).toBe(true);
    expect(drawer('Layout').style.bottom).toBe('48px');
  });
});

describe('favorites', () => {
  it('hearts a tile through the IPTV favorites list', async () => {
    await mount();
    fireEvent.click(within(tile('5_xtream_1')).getAllByTitle(/^Save to favorites$/)[0]);
    await waitFor(() => expect(calls.find((c) => c.url === '/api/favorites' && c.method === 'POST')?.body).toMatchObject({ sourceId: 5, channelId: 'xtream_1', name: 'Reelz' }));
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
  });
});

describe('YouTube favorites', () => {
  it('sit in the same strip as the IPTV ones and are removed from their own list', async () => {
    await mount();
    await waitFor(() => expect(h.props.topBar.favorites.map((f) => f.id)).toEqual([9, 'yt:4']));
    expect(h.props.topBar.favorites[1]).toEqual({
      id: 'yt:4', sourceId: 0, channelId: 'UC9', name: 'NASA', logo: null, url: 'http://nasa', sourceType: 'youtube',
      sourceName: 'YouTube', sourceUrl: 'http://nasa', ytHandle: null, position: 2,
    });
    await act(async () => { await h.props.topBar.onRemoveFavorite('yt:4'); });
    expect(apiClient.delete).toHaveBeenCalledWith('/youtube/favorites/4');
    await act(async () => { await h.props.topBar.onRemoveFavorite(9); });
    expect(calls.some((c) => c.url === '/api/favorites/9' && c.method === 'DELETE')).toBe(true);
  });

  it('a YouTube tile is hearted there, not in the IPTV list', async () => {
    wall = [A, { id: 'UC5', sourceId: 0, sourceType: 'youtube', name: 'Lofi', url: 'http://l' }];
    await mount();
    apiClient.post.mockResolvedValueOnce({ data: { favorite: { id: 5, channelId: 'UC5', name: 'Lofi' } } });
    const heart = () => within(tile('0_UC5')).getAllByTitle(/favorite/)[0];
    await act(async () => { fireEvent.click(heart()); });
    expect(apiClient.post).toHaveBeenCalledWith('/youtube/favorites', { channelId: 'UC5', name: 'Lofi', handle: null, avatarUrl: null, channelUrl: 'http://l' });
    expect(calls.some((c) => c.url === '/api/favorites' && c.method === 'POST')).toBe(false);
    await waitFor(() => expect(heart().title).toMatch(/^Saved/));
    await act(async () => { fireEvent.click(heart()); });
    expect(apiClient.delete).toHaveBeenCalledWith('/youtube/favorites/5');
    expect(toasts()).toEqual([['Saved "Lofi" to favorites', 'success'], ['Removed "Lofi" from favorites', 'success']]);
  });
});

describe('command palette', () => {
  it('lists every command and runs it', async () => {
    await mount();
    const btn = [...document.querySelectorAll('button')].find((b) => /command palette/i.test(b.getAttribute('aria-label') || ''));
    fireEvent.click(btn);
    const text = document.body.textContent;
    ['Search channel', 'AutoFill tiles', 'Random sports channel', 'Random any channel', 'Open channel picker', 'Trending channels', 'All games today',
      'Add YouTube channel', 'Broadcaster coverage', 'Find local news', 'Open favorites', 'Manage blacklist', 'Multi-view settings', 'Change layout',
      'Enter theatre mode', 'Show live scores ticker', 'Clear all streams'].forEach((l) => expect(text, l).toContain(l));
    fireEvent.click(screen.getByText('Show live scores ticker'));
    expect(document.querySelector('[data-body="ticker"]')).toBeTruthy();
  });
});
