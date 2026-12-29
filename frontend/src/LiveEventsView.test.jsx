// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import apiClient from './utils/apiClient';
import { addToMultiview, getMultiviewStreams } from './utils/multiviewManager';
import { showToast } from './components/Toast';
import LiveEventsView from './LiveEventsView';

const player = vi.hoisted(() => ({ props: null }));
vi.mock('./utils/apiClient', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('./utils/multiviewManager', () => ({ addToMultiview: vi.fn(), getMultiviewStreams: vi.fn() }));
vi.mock('./components/Toast', () => ({ showToast: vi.fn() }));
vi.mock('./components/LiveScoresTicker', () => ({ default: () => null }));
vi.mock('./components/VideoQualityBadge', () => ({ default: () => null }));
vi.mock('./components/EventCard', () => ({
  default: ({ event, isLive, score, inMultiview, onClick }) => (
    <button onClick={onClick} data-testid="event">{[event.event_name, isLive, score?.home, inMultiview].join('|')}</button>
  )
}));
vi.mock('./IPTVPlayer', () => ({ default: (p) => { player.props = p; return <div data-testid="player">{p.selectedChannel.name}</div>; } }));

const live = [
  { event_id: 'e1', event_name: 'Bulls v Heat', sport_type: 'basketball', league_name: 'NBA' },
  { event_id: 'e2', event_name: 'Leeds v Hull', sport_type: 'soccer', league_name: 'EFL' }
];
const upcoming = [{ event_id: 'e3', event_name: 'Jets v Bills', sport_type: 'football', league_name: 'NFL' }];
const feed = (n) => ({ id: `c${n}`, name: `Feed ${n}`, url: `u${n}`, logo: null, category: 'Sport', source_id: n, source_type: 'xtream', source_url: 'h', source_username: 'user', source_password: 'pass', source_mac: null, source_name: `Src ${n}` });
const asPlayed = (n, eventId, eventName) => ({
  id: `c${n}`, name: `Feed ${n}`, logo: null, url: `u${n}`, sourceId: n, sourceType: 'xtream', sourceUrl: 'h', sourceUsername: 'user',
  sourcePassword: 'pass', sourceMac: null, sourceName: `Src ${n}`, espnEventId: eventId, espnEventName: eventName
});

const events = () => screen.queryAllByTestId('event').map((n) => n.textContent);
const click = (el) => act(async () => { fireEvent.click(el); });
const tick = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async (props = {}) => {
  const view = render(<LiveEventsView sessionId="S1" {...props} />);
  await act(async () => {});
  return view;
};
const openEvent = async (props) => { await show(props); await click(screen.getByText(/Bulls v Heat/)); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  apiClient.get.mockImplementation(async (url) => ({
    '/live-events/current': { data: { events: live } },
    '/live-events/upcoming?hours=24': { data: { events: upcoming } },
    '/live-scores/all': { data: { success: true, scores: [{ event_id: 'e1', home: 88 }] } },
    '/live-events/e1/channels': { data: { success: true, count: 3, channels: [feed(1), feed(2), feed(3)] } }
  }[url]));
  apiClient.post.mockResolvedValue({ data: { success: true } });
  getMultiviewStreams.mockResolvedValue([{ espnEventId: 'e2', sourceId: 2 }]);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks(); player.props = null; });

describe('the event list', () => {
  it('loads live, upcoming and scores, marking what is on the wall', async () => {
    await show();
    expect(apiClient.get.mock.calls.map((c) => c[0])).toEqual(['/live-events/current', '/live-scores/all', '/live-events/upcoming?hours=24']);
    expect(events()).toEqual(['Bulls v Heat|true|88|false', 'Leeds v Hull|true||true', 'Jets v Bills|false||false']);
  });

  it('filters by sport and league together, and clears', async () => {
    await show();
    fireEvent.click(screen.getByText('basketball (1)'));
    expect(events()).toEqual(['Bulls v Heat|true|88|false']);
    expect(screen.getByText('No events match the selected filters')).toBeTruthy();
    fireEvent.click(screen.getByText('EFL (1)'));
    expect(events()).toEqual([]);
    fireEvent.click(screen.getByText('Clear all'));
    expect(events()).toHaveLength(3);
  });

  it('refreshes on the server, then loads again', async () => {
    await show();
    await click(screen.getByText('Refresh Events'));
    expect(apiClient.post.mock.calls).toEqual([['/live-events/refresh']]);
    expect(apiClient.get.mock.calls.filter((c) => c[0] === '/live-events/current')).toHaveLength(2);
  });

  it('shows why loading failed', async () => {
    apiClient.get.mockRejectedValue(Object.assign(new Error('x'), { response: { data: { error: 'espn down' } } }));
    await show();
    expect(screen.getByText('espn down')).toBeTruthy();
    expect(screen.getByText('No events currently live')).toBeTruthy();
  });

  it('reloads the wall marks when the wall changes', async () => {
    await show();
    getMultiviewStreams.mockResolvedValue([{ espnEventId: 'e1', sourceId: 1 }]);
    await act(async () => { window.dispatchEvent(new Event('multiviewUpdate')); });
    expect(events()[0]).toBe('Bulls v Heat|true|88|true');
  });
});

describe('the channels of an event', () => {
  it('lists them, sends one to the player, plays one in the corner', async () => {
    const onNavigateToPlayer = vi.fn();
    await openEvent({ onNavigateToPlayer });
    expect(screen.getAllByText(/^Feed \d$/).map((n) => n.textContent)).toEqual(['Feed 1', 'Feed 2', 'Feed 3']);
    expect(screen.getByTitle('IPTV Source: Src 2 (Active in Multi-View)')).toBeTruthy();
    fireEvent.click(screen.getAllByTitle('Open in Full Player')[1]);
    expect(onNavigateToPlayer).toHaveBeenCalledWith(feed(2));
    await click(screen.getAllByTitle('Play in Picture-in-Picture')[0]);
    expect(player.props).toMatchObject({
      sessionId: 'S1', selectedChannel: asPlayed(1, 'e1', 'Bulls v Heat'), playbackMethod: 'mpegts-player', theatreMode: false, skipRecovery: false
    });
  });

  it('adds the corner stream to the wall, or says it could not', async () => {
    await openEvent();
    await click(screen.getAllByTitle('Play in Picture-in-Picture')[0]);
    addToMultiview.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await click(screen.getByTitle('Add to Multi-View'));
    await click(screen.getByTitle('Add to Multi-View'));
    expect(addToMultiview).toHaveBeenCalledWith(asPlayed(1, 'e1', 'Bulls v Heat'));
    expect(showToast.mock.calls).toEqual([['Added "Feed 1" to Multi-View', 'success'], ['Failed to add to Multi-View', 'error']]);
  });

  it('says so when nothing matches', async () => {
    apiClient.get.mockImplementation(async (url) => ({ data: url.includes('channels') ? { success: true, channels: [] } : { events: url.includes('current') ? live : [], success: true } }));
    await openEvent();
    expect(screen.getByText('No matching channels found')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Close'));
    expect(screen.queryByText('Available Channels')).toBeNull();
  });
});

describe('auto-test', () => {
  const playing = () => screen.queryByTestId('player')?.textContent;

  it('moves on every 15 s and stops at the last one', async () => {
    await openEvent();
    await click(screen.getByTitle('Auto-Test All Channels'));
    expect(playing()).toBe('Feed 1');
    expect(player.props.skipRecovery).toBe(true);
    expect(screen.getByText('Testing 1 of 3')).toBeTruthy();
    await tick(14999);
    expect(playing()).toBe('Feed 1');
    await tick(1);
    expect(playing()).toBe('Feed 2');
    expect(player.props.selectedChannel).toEqual(asPlayed(2, 'e1', 'Bulls v Heat'));
    await tick(15000);
    expect(playing()).toBe('Feed 3');
    await tick(15000);
    expect(playing()).toBe('Feed 3');
    expect(player.props.skipRecovery).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the game it was started for when its panel is closed', async () => {
    await openEvent();
    await click(screen.getByTitle('Auto-Test All Channels'));
    await click(screen.getByTitle('Close'));
    await tick(15000);
    expect(player.props.selectedChannel).toEqual(asPlayed(2, 'e1', 'Bulls v Heat'));
  });

  it('a failed stream moves on at once, but only once per half second', async () => {
    await openEvent();
    await click(screen.getByTitle('Auto-Test All Channels'));
    await act(async () => { player.props.onStreamError(); player.props.onStreamError(); });
    expect(playing()).toBe('Feed 2');
    expect(player.props.selectedChannel).toEqual(asPlayed(2, 'e1', 'Bulls v Heat'));
    await tick(500);
    await act(async () => { player.props.onStreamError(); });
    expect(playing()).toBe('Feed 3');
  });

  it('stops on the first one that plays', async () => {
    await openEvent();
    await click(screen.getAllByTitle('Auto-test from here')[1]);
    expect(playing()).toBe('Feed 2');
    await act(async () => { player.props.onStreamPlaying(); });
    await tick(60000);
    expect(playing()).toBe('Feed 2');
    expect(screen.queryByText(/^Testing/)).toBeNull();
  });

  it('skips, stops and closes by hand, and leaves no timer behind', async () => {
    await openEvent();
    await click(screen.getByTitle('Auto-Test All Channels'));
    await click(screen.getByTitle('Skip to next channel'));
    expect(playing()).toBe('Feed 2');
    await click(screen.getByTitle('Stop auto-testing'));
    await tick(60000);
    expect(playing()).toBe('Feed 2');
    await click(screen.getByTitle('Auto-Test All Channels'));
    const corner = screen.getByTestId('player').parentElement.parentElement;
    await click(within(corner).getAllByRole('button').at(-1));
    expect(playing()).toBe(undefined);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaving the page stops the test', async () => {
    await openEvent();
    await click(screen.getByTitle('Auto-Test All Channels'));
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });
});
