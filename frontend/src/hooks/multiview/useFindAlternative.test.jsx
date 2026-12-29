// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../components/Toast', () => ({ showToast: vi.fn() }));
vi.mock('../../utils/multiviewManager', () => ({
  addToMultiview: vi.fn(async () => true), removeFromMultiview: vi.fn(async () => true), updateMutedState: vi.fn(async () => true)
}));
import { addToMultiview, removeFromMultiview } from '../../utils/multiviewManager';
import { useFindAlternative } from './useFindAlternative';

const tile = { id: 'xtream_28769', sourceId: 252, name: 'US | Reelz', searchQuery: 'US | Reelz' };
let bodies;
const reply = (msg) => new Response(`${JSON.stringify(msg)}\n`);
const run = async (stream) => {
  const { result } = renderHook(() => useFindAlternative({
    streams: [stream], setStreams: vi.fn(), setStreamQualities: vi.fn(), mutedStreams: new Set(), autoFillSettings: { minQuality: 0 }
  }));
  await act(() => result.current.handleFindAlternative(stream, true));
};

beforeEach(() => {
  localStorage.setItem('auth_token', 'test');
  bodies = [];
  // Like the server: a search for the tile's literal name finds nothing, "Reelz" finds others.
  vi.stubGlobal('fetch', vi.fn(async (_url, { body }) => {
    const b = JSON.parse(body); bodies.push(b);
    const all = b.query === 'Reelz' ? ['REELZ Famous & Infamous', 'USA Reelz'] : [];
    const left = all.filter((n) => !(b.excludeChannelNames || []).includes(n)).map((name) => ({ id: `x_${name}`, sourceId: 9, name }));
    if (b.listOnly) return reply({ type: 'done', success: true, candidates: left });
    return reply(left[0] ? { type: 'done', success: true, channel: { ...left[0], searchQuery: b.query } } : { type: 'done', success: false });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('replaces a dead "US | Reelz" tile with another Reelz, not a sister channel', async () => {
  await run(tile);
  expect(addToMultiview).toHaveBeenCalledWith(expect.objectContaining({ name: 'USA Reelz', searchQuery: 'US | Reelz' }));
  const real = bodies.filter((b) => !b.listOnly);
  expect(real).toHaveLength(1);
  expect(real[0]).toMatchObject({ mode: 'brand', excludeSourceIds: [252] });
  expect(real[0].excludeChannelIds).toContain('xtream_28769');
});

it('still searches a game by its title, once', async () => {
  await run({ id: 'g', sourceId: 3, name: 'NHL 02', espnEventId: '401', espnEventName: 'Wild at Oilers', searchQuery: 'Wild at Oilers', searchOffset: 7 });
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toMatchObject({ query: 'Wild at Oilers', espnEventId: '401', searchOffset: 7, excludeChannelNames: ['NHL 02'] });
});

const wall = (streams, extra = {}) => renderHook((p) => useFindAlternative({
  setStreams: vi.fn(), setStreamQualities: vi.fn(), mutedStreams: new Set(), autoFillSettings: { minQuality: 0 }, refreshStream: vi.fn(), ...extra, ...p
}), { initialProps: { streams } });
const failing = () => vi.stubGlobal('fetch', vi.fn(async (_u, { body }) => { bodies.push(JSON.parse(body)); return reply({ type: 'done', success: false }); }));

it('three tiles of one channel dying together never turn into a random game or into each other', async () => {
  vi.useFakeTimers();
  const urls = [];
  const free = ['A Reelz', 'B Reelz', 'C Reelz'];
  vi.stubGlobal('fetch', vi.fn(async (url, { body }) => {
    urls.push(url);
    const b = JSON.parse(body);
    const left = free.map((n, i) => ({ id: `x${i}`, sourceId: 90 + i, name: 'USA Reelz' })).filter((c) => !b.excludeSourceIds.includes(c.sourceId));
    if (b.listOnly) return reply({ type: 'done', success: true, candidates: left });
    return reply({ type: 'done', success: true, channel: left[0] });
  }));
  const tiles = [1, 2, 3].map((n) => ({ ...tile, id: `t${n}`, sourceId: n }));
  const { result } = wall(tiles);
  await act(async () => { await Promise.all(tiles.map((t) => result.current.handleFindAlternative(t, true))); });
  await act(() => vi.advanceTimersByTimeAsync(14000));
  expect(urls.filter((u) => u.includes('random'))).toEqual([]);
  expect(addToMultiview.mock.calls.map(([c]) => c.id).sort()).toEqual(['x0', 'x1', 'x2']);
  vi.useRealTimers();
});

it('keeps the old tile when the replacement cannot be added', async () => {
  addToMultiview.mockResolvedValueOnce(false);
  await run(tile);
  expect(removeFromMultiview).not.toHaveBeenCalled();
});

it('tries again after a failed search, unless the tile plays or is closed', async () => {
  vi.useFakeTimers();
  failing();
  const refreshStream = vi.fn();
  const { result, rerender } = wall([tile], { refreshStream });
  const fail = () => act(() => result.current.handleFindAlternative(tile, true));
  await fail();
  await act(() => vi.advanceTimersByTimeAsync(61000));
  expect(refreshStream).toHaveBeenCalledTimes(1);
  await fail(); // the second wait is two minutes
  await act(() => vi.advanceTimersByTimeAsync(61000));
  expect(refreshStream).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new CustomEvent('iptv:streamPlaying', { detail: { sourceId: 252, channelId: tile.id } }));
  await act(() => vi.advanceTimersByTimeAsync(600000));
  await fail();
  rerender({ streams: [] });
  await act(() => vi.advanceTimersByTimeAsync(600000));
  expect(refreshStream).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});

it('drops the replacement when the tile was closed, or a slow refresh played, during the search', async () => {
  const closed = wall([]);
  await act(() => closed.result.current.handleFindAlternative(tile, true));
  const { result } = wall([tile]);
  await act(async () => {
    const search = result.current.handleFindAlternative(tile, true, { unlessPlaying: true });
    window.dispatchEvent(new CustomEvent('iptv:streamPlaying', { detail: { sourceId: 252, channelId: tile.id } }));
    await search;
  });
  expect(addToMultiview).not.toHaveBeenCalled();
});

it('a search still running when the page is left does not touch the saved wall', async () => {
  const answer = fetch.getMockImplementation();
  let release;
  const held = new Promise((r) => { release = r; });
  fetch.mockImplementation(async (...args) => { await held; return answer(...args); });
  const { result, unmount } = renderHook(() => useFindAlternative({
    streams: [tile], setStreams: vi.fn(), setStreamQualities: vi.fn(), mutedStreams: new Set(), autoFillSettings: { minQuality: 0 }
  }));
  let search;
  act(() => { search = result.current.handleFindAlternative(tile, true); });
  unmount();
  release();
  await search;
  expect(addToMultiview).not.toHaveBeenCalled();
  expect(removeFromMultiview).not.toHaveBeenCalled();
});
