// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import apiClient from './utils/apiClient';
import IPTVEditor from './IPTVEditor';

vi.mock('./utils/apiClient', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('./IPTVPlayer', () => ({ default: (p) => <div data-testid="player">{JSON.stringify(p)}</div> }));
vi.mock('./components/Editor/GuideFixDrawer', () => ({
  default: ({ channel, onClose }) => <div data-testid="fix"><span>{JSON.stringify(channel)}</span><button onClick={onClose}>close fix</button></div>
}));

const HOUR = 3600000;
const iso = (ms) => new Date(ms).toISOString();
const channels = [
  { match_id: 11, iptv_channel_table_id: 1, iptv_channel_id: 'xtream_1', source_id: 5, name: 'ESPN', logo: 'e.png', url: 'u1', group_title: 'Sports', source_name: 'Prov', epg_channel_id: 'espn.us', epg_channel_name: 'ESPN US', epg_source_name: 'EPG1', use_dummy_epg: 0, enable_live_prefix: 1 },
  { match_id: 12, iptv_channel_table_id: 2, iptv_channel_id: 'xtream_2', source_id: 5, name: 'Event 1', url: 'u2', group_title: null, epg_channel_id: 'dummy_xtream_2', use_dummy_epg: 1 }
];
const show = async (props = {}) => {
  const view = render(<IPTVEditor sessionId="S1" matchedChannels={{}} {...props} />);
  await act(async () => {});
  return view;
};
const click = async (el) => act(async () => { fireEvent.click(el); });
const card = (name) => screen.getByRole('heading', { name, level: 4 }).closest('.cursor-pointer');
const cards = () => [...document.querySelectorAll('.space-y-3 h4')].map((h) => h.textContent);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  apiClient.get.mockImplementation(async (url) => {
    if (url === '/iptv/sources') return { data: { sources: [{ id: 5, auto_detect_live: 0 }, { id: 6, auto_detect_live: 0 }] } };
    if (url === '/epg/matched-channels') return { data: { channels } };
    return { data: { programs: [
      { title: 'Earlier', start: iso(Date.now() - 3 * HOUR), stop: iso(Date.now() - HOUR) },
      { title: 'Game', description: 'Final', category: 'Sport', start: iso(Date.now() - HOUR), stop: iso(Date.now() + HOUR) }
    ] } };
  });
  for (const m of ['post', 'put', 'patch', 'delete']) apiClient[m].mockResolvedValue({ data: { success: true } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('the list', () => {
  it('loads matched channels and counts categories', async () => {
    await show();
    expect(apiClient.get.mock.calls.map((c) => c[0])).toEqual(['/epg/matched-channels', '/iptv/sources']);
    expect(cards()).toEqual(['ESPN', 'Event 1']);
    expect(screen.getByText('2 channels')).toBeTruthy();
    expect(screen.getByText('2 categories')).toBeTruthy();
    expect(card('ESPN').textContent).toContain('IPTV: Prov');
    expect(card('ESPN').textContent).toContain('EPG: ESPN USEPG1');
  });

  it('narrows by search and by category', async () => {
    await show();
    fireEvent.change(screen.getByPlaceholderText('Search channels...'), { target: { value: 'espn us' } });
    expect(cards()).toEqual(['ESPN']);
    fireEvent.change(screen.getByPlaceholderText('Search channels...'), { target: { value: 'nothing' } });
    expect(screen.getByText('No channels match your search')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Search channels...'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Uncategorized/ }));
    expect(cards()).toEqual(['Event 1']);
  });

  it('edits a channel by its database id', async () => {
    await show();
    await click(within(card('ESPN')).getByText('Edit'));
    fireEvent.change(screen.getByDisplayValue('ESPN'), { target: { value: 'ESPN 2' } });
    await click(screen.getByText('Save'));
    expect(apiClient.put.mock.calls).toEqual([['/epg/matched-channels/xtream_1', { name: 'ESPN 2', logo: 'e.png', group_title: 'Sports' }]]);
    expect(apiClient.get.mock.calls.filter((c) => c[0] === '/epg/matched-channels')).toHaveLength(2);
  });

  it('removes a channel after asking, by match id', async () => {
    await show();
    await click(within(card('ESPN')).getByText('Remove'));
    expect(apiClient.delete).not.toHaveBeenCalled();
    const dialog = screen.getByText('Are you sure you want to remove this channel?').closest('.max-w-md');
    await click(within(dialog).getByRole('button', { name: 'Remove Channel' }));
    expect(apiClient.delete.mock.calls).toEqual([['/epg/matched-channels/11']]);
    expect(screen.queryByText('Are you sure you want to remove this channel?')).toBeNull();
  });

  it('switches the dummy guide, the LIVE prefix, and auto-detect for every source', async () => {
    await show();
    const [dummy, live] = within(card('ESPN')).getAllByRole('checkbox');
    await click(dummy);
    await click(live);
    expect(apiClient.put.mock.calls).toEqual([['/epg/matched-channels/11/dummy-epg', { useDummyEpg: true }]]);
    expect(apiClient.patch.mock.calls).toEqual([['/iptv/channels/xtream_1/live-prefix', { enableLivePrefix: false }]]);
    expect(within(card('ESPN')).getAllByRole('checkbox').map((b) => b.checked)).toEqual([true, false]);
    apiClient.patch.mockClear();
    await click(document.querySelector('input.peer'));
    expect(apiClient.patch.mock.calls).toEqual([
      ['/iptv/sources/5/auto-detect-live', { autoDetectLive: true }], ['/iptv/sources/6/auto-detect-live', { autoDetectLive: true }]
    ]);
    expect(screen.queryByText('Program Guide')).toBeNull();
  });

  it('tests a stream inside the card and marks it tested', async () => {
    await show();
    await click(within(card('ESPN')).getAllByRole('button')[0]);
    expect(JSON.parse(screen.getByTestId('player').textContent)).toEqual({
      sessionId: 'S1', selectedChannel: { id: 'xtream_1', name: 'ESPN', logo: 'e.png', url: 'u1' },
      playbackMethod: 'mpegts-player', matchedChannels: {}, theatreMode: false
    });
    await click(within(card('ESPN')).getAllByRole('button')[0]);
    expect(screen.queryByTestId('player')).toBeNull();
    expect(card('ESPN').textContent).toContain('Tested Just now');
  });
});

describe('categories', () => {
  it('renames one for all its channels', async () => {
    await show();
    await click(screen.getByRole('button', { name: 'Categories' }));
    await click(screen.getAllByText('Rename')[0]);
    fireEvent.change(screen.getByDisplayValue('Sports'), { target: { value: 'Sport' } });
    await click(screen.getByText('Save'));
    expect(apiClient.post.mock.calls).toEqual([['/epg/matched-channels/batch-update-category', { oldCategory: 'Sports', newCategory: 'Sport' }]]);
  });
});

describe('the channel drawer', () => {
  it('shows the guide with the running programme marked, and scrolls to it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    Element.prototype.scrollTo = vi.fn();
    await show();
    await click(card('ESPN'));
    expect(apiClient.get).toHaveBeenLastCalledWith('/epg/channel-programs/espn.us');
    expect(screen.getByText('Game').closest('.epg-program').textContent).toContain('LIVE NOW');
    const at = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    expect(screen.getByText('Game').closest('.epg-program').textContent).toMatch(new RegExp(`\\d\\d/\\d\\d ${at(Date.now() - HOUR).slice(0, 3)}`));
    expect(screen.getByText('Earlier').closest('.epg-program').textContent).not.toContain('LIVE NOW');
    expect(Element.prototype.scrollTo).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(300); });
    expect(Element.prototype.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    delete Element.prototype.scrollTo;
  });

  it('fills a dummy channel with a week of three-hour blocks and asks nothing', async () => {
    await show();
    apiClient.get.mockClear();
    await click(card('Event 1'));
    const rows = [...document.querySelectorAll('.epg-program')];
    expect(rows).toHaveLength(56);
    expect(rows[0].textContent).toContain('Event 1Streaming on Event 1Live TV');
    expect(rows[0].textContent).toMatch(/\d\d\/\d\d 00:00to\d\d\/\d\d 03:00$/);
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it('opens the player, or the matcher with the database id', async () => {
    const onNavigateToPlayer = vi.fn(), onFixGuideClose = vi.fn();
    await show({ onNavigateToPlayer, onFixGuideClose });
    await click(card('ESPN'));
    await click(screen.getByText('Watch'));
    expect(onNavigateToPlayer).toHaveBeenCalledWith(channels[0]);
    expect(screen.queryByText('Program Guide')).toBeNull();
    await click(card('ESPN'));
    await click(screen.getByText('Test Stream'));
    expect(screen.getByTestId('player')).toBeTruthy();
    await click(screen.getByText('Fix guide data'));
    expect(JSON.parse(screen.getByTestId('fix').firstChild.textContent)).toEqual({
      id: 'xtream_1', name: 'ESPN', tvgId: 'espn.us', logo: 'e.png', url: 'u1', sourceId: 5
    });
    await click(screen.getByText('close fix'));
    expect(onFixGuideClose).toHaveBeenCalled();
    expect(screen.queryByTestId('fix')).toBeNull();
  });
});

describe('publishing', () => {
  const publish = async (data) => {
    if (data instanceof Error) apiClient.post.mockRejectedValue(data); else apiClient.post.mockResolvedValue({ data });
    await show();
    await click(screen.getByText('Publish Updates'));
    await click(screen.getByText('Confirm & Publish'));
    expect(apiClient.post.mock.calls).toEqual([['/generate/update-all']]);
  };
  it('reports how many logins were updated', async () => {
    await publish({ success: true, updatedCount: 2, channelCount: 9 });
    expect(screen.getByText('Successfully updated 2 credential(s) with 9 channels!')).toBeTruthy();
    await click(screen.getByText('Close'));
    expect(screen.queryByText('Success!')).toBeNull();
  });
  it('says so when there is none to update, and shows a failure', async () => {
    await publish({ success: true, updatedCount: 0 });
    expect(screen.getByText(/No existing credentials to update/)).toBeTruthy();
    cleanup(); apiClient.post.mockClear();
    await publish(Object.assign(new Error('x'), { response: { data: { error: 'disk full' } } }));
    expect(screen.getByText('disk full')).toBeTruthy();
  });
  it('refreshes live events from the header', async () => {
    await show();
    await click(screen.getByText('Refresh Live Events'));
    expect(apiClient.post.mock.calls).toEqual([['/live-events/refresh']]);
  });
});
