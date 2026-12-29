// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import apiClient from '../../utils/apiClient';
import EpgSourcesSummary from './EpgSourcesSummary';

vi.mock('../../utils/apiClient', () => ({ default: { post: vi.fn(), delete: vi.fn() } }));
vi.mock('../../utils/sessionManager', () => ({ default: { getSessionId: () => 'S1' } }));
vi.mock('../EpgRefreshModal', () => ({
  default: ({ isOpen, onClose, progress }) => {
    seen.progress = progress;
    return isOpen ? <button onClick={onClose}>close refresh</button> : null;
  }
}));
const seen = vi.hoisted(() => ({ progress: null }));

const sources = [
  { id: 'sys_1', name: 'Alpha', url: 'http://a/x.xml', enabled: true, channelCount: 100, programCount: 1000, last_updated: '2026-01-10T10:00:00Z' },
  { id: 'sys_2', name: 'Beta', url: 'http://b/x.xml', channel_count: '50', program_count: '500', verified: false, notes: 'check me' },
  { id: 'sys_3', name: 'Gamma', url: 'http://c/x.xml', enabled: false, channelCount: 7, programCount: 7 },
  { id: 'user_9', name: 'Mine', url: 'http://d/x.xml', isUserSource: true, last_updated: '2026-01-10T11:00:00Z' },
  { id: 'sys_5', name: 'Old', url: 'http://e/x.xml', last_updated: '2025-01-01T00:00:00Z' }
];

const json = (body, ok = true, status = 200) => ({ ok, status, statusText: 'Bad', json: async () => body });
let status, onSourcesUpdated;
const urls = () => fetch.mock.calls.map(([u, o]) => `${o?.method || 'GET'} ${u.replace(/_t=\d+/, '_t=T')}${o?.body ? ' ' + o.body : ''}`);
const show = async (list = sources) => {
  const view = render(<EpgSourcesSummary sources={list} onSourcesUpdated={onSourcesUpdated} />);
  await act(async () => {});
  return view;
};
const tick = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const cardOf = (name) => screen.getByText(name).closest('article');
const states = () => Object.fromEntries(seen.progress.sources.map((s) => [s.name, s.status]));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-01-10T12:00:00Z') });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  status = { running: null, runs: [] };
  onSourcesUpdated = vi.fn();
  localStorage.setItem('auth_token', 'tok');
  global.fetch = vi.fn(async (u) => (u.includes('/epg-sync/status') ? json(status)
    : u.includes('/sources') ? json({ sources: ['fresh'] }) : json({ started: true })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('the summary', () => {
  it('adds up the enabled sources and labels each one', async () => {
    await show();
    const tile = (label) => screen.getByText(label).nextElementSibling.textContent;
    expect(tile('Active Sources')).toBe('4/5');
    expect(tile('Total Channels')).toBe('150');
    expect(tile('Total Programs')).toBe('1,500');
    expect(tile('Avg Programs/Channel')).toBe('10');
    expect(tile('Sources with data:')).toBe('3');
    expect(tile('Avg channels/source:')).toBe('38');
    expect(tile('Last refreshed:')).toBe(new Date('2026-01-10T11:00:00Z').toLocaleString());
    const label = (name) => cardOf(name).querySelector('.rounded-full').textContent;
    expect(['Alpha', 'Beta', 'Gamma', 'Mine', 'Old'].map(label)).toEqual(['Active', 'Unverified', 'Disabled', 'Failed', 'Offline']);
    expect(cardOf('Beta').textContent).toContain('check me');
    expect(cardOf('Beta').textContent).toContain('Last updated: Unknown');
  });

  it('with no sources offers only the refresh', async () => {
    await show([]);
    expect(screen.getByText(/No EPG sources loaded yet/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('one source', () => {
  it('refreshes by url and reports the counts', async () => {
    apiClient.post.mockResolvedValue({ data: { success: true, channelCount: 1234, programCount: 5 } });
    await show();
    await act(async () => { fireEvent.click(within(cardOf('Alpha')).getByTitle('Refresh this source')); });
    expect(apiClient.post.mock.calls).toEqual([['/epg-refresh/source', { url: 'http://a/x.xml' }]]);
    expect(screen.getByText('EPG Source Refreshed Successfully')).toBeTruthy();
    expect(screen.getByText('Channels: 1,234')).toBeTruthy();
    expect(onSourcesUpdated).toHaveBeenCalledWith();
    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByText('EPG Source Refreshed Successfully')).toBeNull();
  });

  it('shows why a refresh failed', async () => {
    apiClient.post.mockRejectedValue(Object.assign(new Error('x'), { response: { data: { error: 'no route' } } }));
    await show();
    await act(async () => { fireEvent.click(within(cardOf('Alpha')).getByTitle('Refresh this source')); });
    expect(screen.getByText('Failed to Refresh EPG Source')).toBeTruthy();
    expect(screen.getByText('no route')).toBeTruthy();
  });

  it("deletes only the user's own, after asking, by its bare id", async () => {
    apiClient.delete.mockResolvedValue({ data: { success: true } });
    await show();
    expect(screen.getAllByTitle('Delete this source')).toHaveLength(1);
    fireEvent.click(within(cardOf('Mine')).getByTitle('Delete this source'));
    expect(apiClient.delete).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText('Delete')); });
    expect(apiClient.delete.mock.calls).toEqual([['/user-epg-sources/9']]);
    expect(screen.queryByText('Confirm Delete')).toBeNull();
    expect(screen.getByText('EPG source deleted')).toBeTruthy();
  });
});

describe('refreshing them all', () => {
  const OLD = { id: 40, status: 'ok', trigger: 'schedule' };
  const run = (over) => ({ id: 41, trigger: 'manual', status: 'running', step: 'Starting', sources: [], ...over });
  const start = async () => {
    status = { running: null, runs: [OLD] };
    await show();
    await act(async () => { fireEvent.click(screen.getByText('Refresh EPG Sources')); });
  };
  const now = async (next) => { status = next; await tick(2000); };
  const busy = () => !!screen.queryByText('Refreshing…');

  it('starts the sync, follows its run source by source, and ends with it', async () => {
    await start();
    expect(urls()).toEqual([
      'GET /api/epg-sync/status', 'GET /api/epg-sync/status', 'POST /api/epg/parse {"force":true}', 'GET /api/epg-sync/status'
    ]);
    for (const [, o] of fetch.mock.calls) expect(o.headers.Authorization).toBe('Bearer tok');
    expect(states()).toEqual({ Alpha: 'pending', Beta: 'pending', Gamma: 'disabled', Mine: 'pending', Old: 'pending' });
    expect(within(cardOf('Mine')).getByText('Processing')).toBeTruthy();

    // The worker takes a moment to record its run: the one before it is not the answer.
    await tick(4000);
    expect(busy()).toBe(true);

    await now({ running: run({ step: 'Loading Beta', sources: [{ name: 'Alpha', status: 'unchanged' }] }), runs: [OLD] });
    expect(states()).toEqual({ Alpha: 'complete', Beta: 'refreshing', Gamma: 'disabled', Mine: 'pending', Old: 'pending' });
    expect(seen.progress).toMatchObject({ currentSource: 2, totalSources: 4, currentSourceName: 'Beta', currentMessage: 'Loading Beta' });
    expect(seen.progress.sources[0]).toMatchObject({ channels: 100, programs: 1000 });

    const outcomes = [{ name: 'Alpha', status: 'unchanged' }, { name: 'Beta', status: 'loaded', channels: 3, programs: 4 }, { name: 'Mine', status: 'failed', error: 'timed out' }, { name: 'Old', status: 'loaded', channels: 1, programs: 2 }];
    await now({ running: null, runs: [run({ status: 'partial', step: null, summary: 'Updated 2 sources · 1 failed: Mine', sources: outcomes }), OLD] });
    expect(states()).toEqual({ Alpha: 'complete', Beta: 'complete', Gamma: 'disabled', Mine: 'failed', Old: 'complete' });
    expect(seen.progress).toMatchObject({ status: 'complete', error: null, currentMessage: 'Updated 2 sources · 1 failed: Mine' });
    expect(seen.progress.sources[1]).toMatchObject({ channels: 3, programs: 4 });
    expect(seen.progress.sources[3].error).toBe('timed out');
    expect(busy()).toBe(false);
    expect(onSourcesUpdated.mock.calls).toEqual([[['fresh']]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('says so when everything failed', async () => {
    await start();
    await now({ running: null, runs: [run({ status: 'failed', summary: '4 failed: all' }), OLD] });
    expect(seen.progress).toMatchObject({ status: 'complete', error: '4 failed: all' });
  });

  it('gives up when the sync never starts', async () => {
    await start();
    await tick(64000);
    expect(seen.progress.error).toBe('The guide update did not start. Please try again.');
    expect(busy()).toBe(false);
  });

  it('gives up when the run dies, but not over a few missed answers', async () => {
    await start();
    await now({ running: run(), runs: [OLD] });
    await now({ running: null, runs: [OLD] });
    await tick(10000);
    expect(busy()).toBe(true);
    await now({ running: run({ step: 'Loading Old' }), runs: [OLD] });
    await now({ running: null, runs: [OLD] });
    await tick(30000);
    expect(seen.progress.error).toBe('The guide update stopped before it finished.');
    expect(busy()).toBe(false);
  });

  it('gives up when the server stays away', async () => {
    await start();
    fetch.mockRejectedValue(new Error('offline'));
    await tick(30000);
    expect(seen.progress.error).toMatch(/^Lost contact with the server/);
    expect(busy()).toBe(false);
  });

  it('reports a refused start and frees the button', async () => {
    global.fetch = vi.fn(async (u) => (u.includes('parse') ? json({}, false, 503) : json(status)));
    await start();
    expect(seen.progress).toMatchObject({ status: 'complete', error: 'Failed to refresh EPG data: 503 Bad' });
    expect(busy()).toBe(false);
  });

  it('closing the window clears it, and the button frees when the run ends', async () => {
    await start();
    fireEvent.click(screen.getByText('close refresh'));
    expect(seen.progress).toEqual({ status: 'starting', sources: [], currentSource: 0, totalSources: 0, error: null });
    expect(busy()).toBe(true);
    await now({ running: null, runs: [run({ status: 'ok' }), OLD] });
    expect(busy()).toBe(false);
    expect(screen.queryByText('close refresh')).toBeNull();
  });

  it('joins a refresh the user already started, and lets go on unmount', async () => {
    status = { running: run({ step: 'Waiting for an account to finish saving (Beta)', sources: [{ name: 'Alpha', status: 'failed', error: 'e' }] }), runs: [] };
    const view = await show();
    expect(states()).toEqual({ Alpha: 'failed', Beta: 'refreshing', Gamma: 'disabled', Mine: 'pending', Old: 'pending' });
    expect(busy()).toBe(true);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves a scheduled sync to the sidebar', async () => {
    status = { running: run({ trigger: 'schedule' }), runs: [] };
    await show();
    expect(busy()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asked for during a scheduled sync, waits for it, then starts and follows its own', async () => {
    const posts = () => urls().filter((u) => u.startsWith('POST')).length;
    status = { running: run({ trigger: 'schedule', step: 'Checking Alpha' }), runs: [] };
    await show();
    await act(async () => { fireEvent.click(screen.getByText('Refresh EPG Sources')); });
    expect(states().Alpha).toBe('refreshing');
    expect(seen.progress.currentMessage).toMatch(/^Waiting for the scheduled update/);
    expect(posts()).toBe(0);
    // Quiet for a while (the computer just woke) is not finished.
    await now({ running: null, stalled: run({ trigger: 'schedule' }), runs: [] });
    expect(posts()).toBe(0);
    expect(busy()).toBe(true);
    // It ends without a trace: nothing was new.
    await now({ running: null, runs: [] });
    expect(posts()).toBe(1);
    expect(busy()).toBe(true);
    await now({ running: run({ id: 42, step: 'Loading Beta' }), runs: [] });
    expect(states().Beta).toBe('refreshing');
    await now({ running: null, runs: [run({ id: 42, status: 'ok', summary: 'Updated 1 source' })] });
    expect(seen.progress).toMatchObject({ status: 'complete', error: null, currentMessage: 'Updated 1 source' });
    expect(busy()).toBe(false);
    expect(posts()).toBe(1);
  });
});
