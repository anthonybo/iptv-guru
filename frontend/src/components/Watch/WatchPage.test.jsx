// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Regression cover for WatchPage after its split into components/Watch/*
// (useLineup, useWatchKeys, GuideStrip, FeedsPopover, PlaybackMenu,
// ProgramInfo, StageControls). The player is a stub that prints its props.

const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
const mv = vi.hoisted(() => ({ addToMultiview: vi.fn(), getMultiviewStreams: vi.fn() }));
vi.mock('../../IPTVPlayer', () => ({
  default: ({ selectedChannel, playbackMethod, sessionId }) => (
    <div data-testid="player">{`${sessionId}|${selectedChannel.id}|${selectedChannel.sourceId}|${playbackMethod}`}</div>
  ),
}));
vi.mock('../Toast', () => toast);
vi.mock('../MultiView/slateFonts', () => ({ ensureFontsLoaded: vi.fn() }));
vi.mock('../MultiView/slateData', () => ({ getToken: () => 'tok' }));
vi.mock('../../utils/multiviewManager', () => mv);

// eslint-disable-next-line import/first
import WatchPage from './WatchPage';

const MIN = 60000;
const now = Date.now();
const iso = (offMin) => new Date(now + offMin * MIN).toISOString();
const ch = (key, number, name, category) => ({ key, number, name, category, epgSourceId: 'src', epgChannelId: `${key}.us` });
const LINEUP = {
  channels: [ch('k1', 101, 'News One', 'News'), ch('k2', 102, 'Sports Two', 'Sports'), ch('k3', 103, 'Movies Three', 'Movies')],
  programs: {
    k1: [{ start: iso(-20), stop: iso(40), title: 'Morning Report', description: 'Headlines.' }, { start: iso(40), stop: iso(100), title: 'Midday Desk' }],
    k2: [{ start: iso(-10), stop: iso(50), title: 'Big Match', isLive: true }],
    k3: [],
  },
  guideUpdatedAt: iso(-5),
};
const FEED_A = { id: 'xtream_1', sourceId: 5, sourceName: 'http://alpha.tv', name: 'News One' };
const FEED_B = { id: 'xtream_9', sourceId: 6, sourceName: 'http://beta.tv', name: 'News One HD' };
const SELECTED = { ...FEED_A, guideKey: 'k1', url: 'http://alpha.tv/live/1.ts', sourceType: 'xtream', alternates: [FEED_A, FEED_B] };
const SPORTS_FEEDS = [{ id: 'xtream_77', sourceId: 5, sourceName: 'http://alpha.tv', name: 'Sports Two', url: 'http://alpha.tv/live/77.ts' }];

let lineupResponse;
const json = (body, ok = true, status = 200) => Promise.resolve({ ok, status, json: () => Promise.resolve(body) });
const fetchMock = vi.fn((url) => {
  const u = String(url);
  if (u.startsWith('/api/guide/lineup')) return lineupResponse();
  if (u.startsWith('/api/guide/feeds')) return json({ feeds: u.includes('k2.us') ? SPORTS_FEEDS : [] });
  if (u.startsWith('/api/live-events/channel-candidates/quality')) return json({ status: 'passed', resolution: '1080p', fps: 30 });
  return json({}, false, 404);
});

const strip = () => screen.getByRole('region', { name: 'What else is on' });
const feedBox = () => screen.getByRole('button', { name: /^Feed \d of \d/ });
const renderWatch = async (props = {}) => {
  const utils = render(<WatchPage sessionId="sess-9" selectedChannel={SELECTED} onBack={vi.fn()} onTune={vi.fn()} {...props} />);
  await within(strip()).findByText('Sports Two');
  return utils;
};
const key = (k) => act(() => { fireEvent.keyDown(window, { key: k }); });

describe('WatchPage', () => {
  beforeEach(() => {
    localStorage.clear();
    lineupResponse = () => json(LINEUP);
    fetchMock.mockClear();
    global.fetch = fetchMock;
    toast.showToast.mockReset();
    mv.addToMultiview.mockReset().mockResolvedValue(true);
    mv.getMultiviewStreams.mockReset().mockResolvedValue([]);
  });
  afterEach(cleanup);

  it('renders the playing channel, the player, and the guide strip from the lineup', async () => {
    await renderWatch();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/guide/lineup?hours=3');
    expect(screen.getByTestId('player').textContent).toBe('sess-9|xtream_1|5|mpegts-player');
    // Strip: every channel, position, what's on.
    const s = within(strip());
    ['News One', 'Sports Two', 'Movies Three'].forEach((n) => s.getByText(n));
    expect(s.getByText(/1 of 3/)).toBeTruthy();
    expect(s.getByText('Morning Report')).toBeTruthy();
    expect(s.getByText('Big Match')).toBeTruthy();
    expect(s.getByText('LIVE')).toBeTruthy();
    expect(s.getByText('No listings')).toBeTruthy();
    expect(s.getByTitle('News One (playing)')).toBeTruthy();
    // Info column: on now + next.
    expect(screen.getByRole('heading', { level: 1, name: 'Morning Report' })).toBeTruthy();
    expect(screen.getByText('Headlines.')).toBeTruthy();
    expect(screen.getByText(/Midday Desk/, { selector: '.wp-next' })).toBeTruthy();
    expect(screen.getByText(/Guide updated 5 min ago/)).toBeTruthy();
  });

  it('says when the guide fails to load and Try again re-asks', async () => {
    lineupResponse = () => json({ error: 'guide offline' }, false, 503);
    render(<WatchPage sessionId="s" selectedChannel={SELECTED} />);
    expect(await within(strip()).findByText(/Couldn.t load the guide: guide offline/)).toBeTruthy();
    lineupResponse = () => json(LINEUP);
    await act(async () => { fireEvent.click(within(strip()).getByRole('button', { name: 'Try again' })); });
    expect(await within(strip()).findByText('Sports Two')).toBeTruthy();
  });

  it('with nothing selected it says so and offers the way back', () => {
    const onBack = vi.fn();
    render(<WatchPage selectedChannel={null} onBack={onBack} backLabel="Back to Guide" />);
    expect(screen.getByRole('heading', { name: 'Nothing playing' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Guide' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('the feed box opens the Feeds popover; Play on another feed switches the player to it', async () => {
    await renderWatch();
    expect(feedBox().textContent).toMatch(/Feed 1 of 2/);
    expect(screen.queryByRole('dialog', { name: 'Feeds' })).toBeNull();
    fireEvent.click(feedBox());
    const pop = screen.getByRole('dialog', { name: 'Feeds' });
    expect(within(pop).getByRole('heading', { name: 'Feeds for News One' })).toBeTruthy();
    expect(within(pop).getByText('2 feeds, one per account, best first')).toBeTruthy();
    expect(within(pop).getByText('alpha.tv')).toBeTruthy();
    expect(within(pop).getByText('beta.tv')).toBeTruthy();
    expect(within(pop).getByText('Connecting')).toBeTruthy(); // feed 1 is on
    await waitFor(() => expect(mv.getMultiviewStreams).toHaveBeenCalled());

    fireEvent.click(within(pop).getByRole('button', { name: 'Play' }));
    expect(screen.getByTestId('player').textContent).toBe('sess-9|xtream_9|6|mpegts-player');
    expect(feedBox().textContent).toMatch(/Feed 2 of 2/);
  });

  it("a feed's Test reads it with the quality probe and shows the reading", async () => {
    await renderWatch();
    fireEvent.click(feedBox());
    const pop = screen.getByRole('dialog', { name: 'Feeds' });
    await act(async () => { fireEvent.click(within(pop).getByRole('button', { name: 'Test' })); });
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes('/quality'));
    expect(call[1].method).toBe('POST');
    expect(JSON.parse(call[1].body)).toEqual({ sourceId: 6, channelId: 'xtream_9' });
    expect(await within(pop).findByText('1080p · 30 fps')).toBeTruthy();
  });

  it('a feed on an account a Multi-View tile uses asks before switching', async () => {
    mv.getMultiviewStreams.mockResolvedValue([{ sourceId: 6 }]);
    await renderWatch();
    fireEvent.click(feedBox());
    const pop = screen.getByRole('dialog', { name: 'Feeds' });
    expect(await within(pop).findByText(/A Multi-View tile is using this account/)).toBeTruthy();
    fireEvent.click(within(pop).getByRole('button', { name: 'Play' }));
    expect(screen.getByTestId('player').textContent).toContain('|xtream_1|');
    fireEvent.click(within(pop).getByRole('button', { name: 'Switch anyway' }));
    expect(screen.getByTestId('player').textContent).toContain('|xtream_9|');
  });

  it('the Playback menu lists the players; choosing one switches the player and is remembered', async () => {
    await renderWatch();
    const btn = screen.getByRole('button', { name: /Playback · TS/ });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    const menu = screen.getByRole('menu');
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringMatching(/^TS/), expect.stringMatching(/^HLS/), expect.stringMatching(/^HLS remux/), expect.stringMatching(/^Test video/),
    ]);
    expect(items[0].getAttribute('aria-checked')).toBe('true');
    fireEvent.click(items[1]);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByTestId('player').textContent).toBe('sess-9|xtream_1|5|hls-player');
    expect(screen.getByRole('button', { name: /Playback · HLS/ })).toBeTruthy();
    expect(localStorage.getItem('watch.playback')).toBe('hls-player');
  });

  it('opening the Playback menu closes the Feeds popover and vice versa', async () => {
    await renderWatch();
    fireEvent.click(feedBox());
    expect(screen.getByRole('dialog', { name: 'Feeds' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Playback · TS/ }));
    expect(screen.queryByRole('dialog', { name: 'Feeds' })).toBeNull();
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.click(feedBox());
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keys: F opens feeds and Esc closes them; Esc with nothing open goes back', async () => {
    const onBack = vi.fn();
    await renderWatch({ onBack });
    key('f');
    expect(screen.getByRole('dialog', { name: 'Feeds' })).toBeTruthy();
    key('Escape');
    expect(screen.queryByRole('dialog', { name: 'Feeds' })).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
    key('Escape');
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('keys: ↓ previews the next channel without retuning, Enter tunes to it', async () => {
    const onTune = vi.fn();
    await renderWatch({ onTune });
    key('ArrowDown');
    expect(screen.getByText('Previewing')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Big Match' })).toBeTruthy();
    expect(screen.getByTestId('player').textContent).toContain('|xtream_1|');
    expect(within(strip()).getByText(/2 of 3/)).toBeTruthy();
    await act(async () => { fireEvent.keyDown(window, { key: 'Enter' }); });
    expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/guide/feeds?source=src&channel=k2.us')).toBe(true);
    expect(onTune).toHaveBeenCalledWith(expect.objectContaining({ id: 'xtream_77', name: 'Sports Two', guideKey: 'k2', alternates: SPORTS_FEEDS }));
  });

  it('keys: Esc while previewing returns to the playing channel', async () => {
    const onBack = vi.fn();
    await renderWatch({ onBack });
    key('ArrowDown');
    key('Escape');
    expect(screen.getByText('Watching', { selector: '.wp-state' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Morning Report' })).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });

  it('keys: G hides and shows the guide strip; W adds to Multi-View', async () => {
    await renderWatch();
    key('g');
    expect(screen.queryByRole('region', { name: 'What else is on' })).toBeNull();
    key('g');
    expect(strip()).toBeTruthy();
    await act(async () => { fireEvent.keyDown(window, { key: 'w' }); });
    expect(mv.addToMultiview).toHaveBeenCalledWith(expect.objectContaining({ id: 'xtream_1', searchQuery: 'News One' }));
    expect(toast.showToast).toHaveBeenCalledWith('Added News One to Multi-View', 'success');
  });

  it('keys are ignored while the page is not active', async () => {
    await renderWatch({ active: false });
    key('f');
    expect(screen.queryByRole('dialog', { name: 'Feeds' })).toBeNull();
  });

  it('clicking a strip row previews it; clicking it again tunes', async () => {
    const onTune = vi.fn();
    await renderWatch({ onTune });
    const row = within(strip()).getByTitle('Preview Movies Three; click again to tune');
    fireEvent.click(row);
    expect(screen.getByRole('button', { name: /Tune to 103 Movies Three/ })).toBeTruthy();
    await act(async () => { fireEvent.click(within(strip()).getByTitle('Preview Movies Three; click again to tune')); });
    // No feed for it in any account: says so rather than tuning.
    expect(onTune).not.toHaveBeenCalled();
    expect(toast.showToast).toHaveBeenCalledWith('No feed for Movies Three in your accounts', 'info');
  });

  describe('on a phone', () => {
    beforeEach(() => { window.matchMedia = (q) => ({ matches: q.includes('pointer: coarse'), addEventListener() {}, removeEventListener() {} }); });
    afterEach(() => { delete window.matchMedia; });

    it('lists every channel under the picture instead of the five-row timeline, and a tap tunes', async () => {
      const many = Array.from({ length: 40 }, (_, i) => ch(`m${i}`, 200 + i, `More ${i}`, 'News'));
      lineupResponse = () => json({ ...LINEUP, channels: [...LINEUP.channels, ...many] });
      const onTune = vi.fn();
      render(<WatchPage sessionId="sess-9" selectedChannel={SELECTED} onBack={vi.fn()} onTune={onTune} />);
      const row = await within(strip()).findByRole('button', { name: 'Sports Two: Big Match' });
      expect(within(strip()).getAllByRole('listitem')).toHaveLength(43);
      expect(within(strip()).getByRole('button', { name: /News One.*watching/ }).getAttribute('aria-current')).toBe('true');
      fireEvent.click(row);
      await waitFor(() => expect(onTune).toHaveBeenCalledWith(expect.objectContaining({ id: 'xtream_77', guideKey: 'k2' })));
    });

    it('a tap on the picture shows its controls, for a while', async () => {
      const { container } = render(<WatchPage sessionId="sess-9" selectedChannel={SELECTED} onBack={vi.fn()} onTune={vi.fn()} />);
      await within(strip()).findByRole('button', { name: /Sports Two/ });
      vi.useFakeTimers();
      try {
        const stage = container.querySelector('.wp-stage');
        fireEvent.click(stage);
        expect(stage.className).toContain('tapped');
        act(() => { vi.advanceTimersByTime(4100); });
        expect(stage.className).not.toContain('tapped');
      } finally { vi.useRealTimers(); }
    });
  });
});
