// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Page-level regression cover for MyIPTVs after its split into hooks/,
// components/, views/ and accountRow/. Every service is mocked; nothing here
// touches the network.

const svc = vi.hoisted(() => ({
  getUserSources: vi.fn(),
  getRefreshJobStatus: vi.fn(),
  getRefreshJobResults: vi.fn(),
  startRefreshJob: vi.fn(),
  cancelRefreshJob: vi.fn(),
  testStreams: vi.fn(),
  deleteSource: vi.fn(),
  updateSourceNickname: vi.fn(),
  refreshAccountInfo: vi.fn(),
  updateSourceCredentials: vi.fn(),
}));
const top = vi.hoisted(() => ({ get: vi.fn(), saveTests: vi.fn() }));
const stats = vi.hoisted(() => ({ get: vi.fn() }));
const ctx = vi.hoisted(() => ({ value: null }));

vi.mock('../../services/iptvSourcesService', () => ({ default: svc }));
vi.mock('../../services/topAccountsService', () => ({ default: top }));
vi.mock('../../services/sourceStatsService', () => ({ default: stats }));
vi.mock('../../contexts/AppContext', () => ({ useAppContext: () => ctx.value }));
vi.mock('../../components/StreamDiagnosticsModal', () => ({
  default: ({ isOpen, sourceName }) => (isOpen ? <div role="dialog" aria-label="Stream diagnostics">{sourceName}</div> : null),
}));

// eslint-disable-next-line import/first
import MyIPTVs from './MyIPTVs';
// eslint-disable-next-line import/first
import { resumeTestRun } from '../../services/testRunStore';

const DAY = 86400;
const inDays = (d) => String(Math.round(Date.now() / 1000) + d * DAY);
const x = (id, host, over = {}) => ({
  id, type: 'xtream', url: `http://${host}:8080`, username: `u${id}`, password: `p${id}`,
  channel_count: 1000, exp_date: inDays(300), last_refresh_status: 'success', ...over,
});
// 3 servers: alpha (3 working), beta (1 working + 1 failing), gamma (1 expired + 1 throttled).
const SOURCES = [
  x(1, 'alpha.tv'), x(2, 'alpha.tv'), x(3, 'alpha.tv'),
  x(4, 'beta.tv'), x(5, 'beta.tv', { last_refresh_status: 'error' }),
  x(6, 'gamma.tv', { exp_date: inDays(-10) }), x(7, 'gamma.tv', { last_refresh_status: 'rate_limited' }),
];

const acct = (id, host, score) => ({
  id, host, login: `u${id}`, score, known: 100, siblings: 0, type: 'xtream',
  signals: { plays: 1, picture: 1, speed: 1, conns: 1, time: 1, usa: 1, near: 1 },
  readings: { passed: 5, tested: 5, bestHeight: 1080, medianMs: 1000, maxConnections: 3, daysLeft: 300, usaChannels: 10, uhdChannels: 0 },
});
const RANKING = {
  top: [acct(2, 'alpha.tv', 93), acct(4, 'beta.tv', 81)],
  ranked: 2, leftOut: { expired: 1, noVideo: 0, inactive: 0, disabled: 0 }, untested: 0, untestedIds: [],
  weights: { plays: 30, picture: 15, speed: 10, conns: 15, time: 15, usa: 10, near: 5 },
};
const DIAG = { passed: 5, tested: 5, overallStatus: 'healthy', results: [] };

const tab = (label, n) => screen.getByRole('tab', { name: new RegExp(`^${label}\\s*${n}$`) });
const serverLine = (domain) => screen.getByText(domain, { selector: 'b' }).closest('[role="button"]');
const renderPage = async (props = {}) => {
  const utils = render(<MyIPTVs {...props} />);
  await screen.findByText('alpha.tv', { selector: 'b' });
  return utils;
};

describe('My IPTV Sources page', () => {
  beforeEach(() => {
    localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    ctx.value = { sourceListRevision: 0, bumpSourceListRevision: vi.fn(), setShowAddModal: vi.fn() };
    Object.values(svc).forEach((f) => f.mockReset());
    svc.getUserSources.mockResolvedValue(SOURCES);
    svc.getRefreshJobStatus.mockResolvedValue({ running: null, runs: [] });
    svc.getRefreshJobResults.mockResolvedValue({});
    svc.startRefreshJob.mockResolvedValue({ run: { id: 'run-1', mode: 'all', total: 3, done: 0, status: 'running' } });
    svc.testStreams.mockResolvedValue({ success: true, diagnostics: DIAG });
    top.get.mockReset().mockResolvedValue(RANKING);
    top.saveTests.mockReset().mockResolvedValue({ saved: 0 });
    stats.get.mockReset().mockResolvedValue({ stats: [] });
  });
  afterEach(cleanup);

  it('renders the header and one Servers line per host with a plain health verdict', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { name: 'My IPTV Sources' })).toBeTruthy();
    expect(svc.getUserSources).toHaveBeenCalledTimes(1);
    expect(within(serverLine('alpha.tv')).getByText('All 3 work')).toBeTruthy();
    expect(within(serverLine('beta.tv')).getByText('1 needs you')).toBeTruthy();
    expect(serverLine('gamma.tv')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Servers$/ }).getAttribute('aria-pressed')).toBe('true');
    // Lines start closed: no account rows yet.
    expect(screen.queryByText('u1')).toBeNull();
  });

  it('status tabs show bucket counts and filter what is listed', async () => {
    await renderPage();
    expect(tab('All', 7).getAttribute('aria-selected')).toBe('true');
    tab('Working', 4); tab('Failing', 1); tab('Expired', 1); tab('Throttled', 1);

    fireEvent.click(tab('Failing', 1));
    expect(tab('Failing', 1).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByText('alpha.tv', { selector: 'b' })).toBeNull();
    expect(within(serverLine('beta.tv')).getByText('Not working')).toBeTruthy();
    expect(screen.queryByText('gamma.tv', { selector: 'b' })).toBeNull();

    fireEvent.click(tab('Working', 4));
    expect(within(serverLine('alpha.tv')).getByText('All 3 work')).toBeTruthy();
    expect(within(serverLine('beta.tv')).getByText('Works')).toBeTruthy();
    expect(screen.queryByText('gamma.tv', { selector: 'b' })).toBeNull();

    fireEvent.click(tab('Expired', 1));
    expect(serverLine('gamma.tv')).toBeTruthy();
    expect(screen.queryByText('beta.tv', { selector: 'b' })).toBeNull();
    expect(screen.getByText(/Subscription end date has passed/)).toBeTruthy();
  });

  it('opening a server line shows its account rows; View channels calls onViewChannels', async () => {
    const onViewChannels = vi.fn();
    await renderPage({ onViewChannels });
    fireEvent.click(serverLine('alpha.tv'));
    expect(serverLine('alpha.tv').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('u1')).toBeTruthy();
    expect(screen.getByText('u2')).toBeTruthy();
    expect(screen.getByText('u3')).toBeTruthy();
    expect(screen.queryByText('u4')).toBeNull(); // beta still closed

    const row = screen.getByText('u2').closest('[data-source-id]');
    fireEvent.click(within(row).getByTitle('View channels'));
    expect(onViewChannels).toHaveBeenCalledWith(expect.objectContaining({ id: 2, url: 'http://alpha.tv:8080' }));
  });

  it("a row's Test streams calls testStreams for that account and shows the result pill", async () => {
    await renderPage();
    fireEvent.click(serverLine('beta.tv'));
    const row = screen.getByText('u5').closest('[data-source-id]');
    await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'Test streams' })); });
    expect(svc.testStreams).toHaveBeenCalledTimes(1);
    expect(svc.testStreams).toHaveBeenCalledWith(5, expect.anything());
    await waitFor(() => expect(within(row).getByText('5/5')).toBeTruthy());
    // A solo manual test opens the diagnostics modal.
    expect(screen.getByRole('dialog', { name: 'Stream diagnostics' })).toBeTruthy();
  });

  it("a server line's Test all tests every account on that server", async () => {
    await renderPage();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Test streams for all 3' })); });
    await waitFor(() => expect(svc.testStreams).toHaveBeenCalledTimes(3));
    expect(svc.testStreams.mock.calls.map((c) => c[0]).sort()).toEqual([1, 2, 3]);
    // It does not open the line.
    expect(serverLine('alpha.tv').getAttribute('aria-expanded')).toBe('false');
  });

  it('the bucket-wide Test all on a tab tests exactly what that tab shows', async () => {
    await renderPage();
    fireEvent.click(tab('Failing', 1));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Test all\s*1$/ })); });
    await waitFor(() => expect(svc.testStreams).toHaveBeenCalledTimes(1));
    expect(svc.testStreams.mock.calls[0][0]).toBe(5);
  });

  it("the drawer's Resume while a Test all is running does not start a second run alongside it", async () => {
    // Review finding (2026-11-25): the resume handler was registered once with the
    // first render's functions, whose "already testing" check never saw the run.
    svc.testStreams.mockImplementation(() => new Promise(() => {})); // every test stays in flight
    await renderPage();
    fireEvent.click(tab('Working', 4));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Test all\s*4$/ })); });
    await waitFor(() => expect(svc.testStreams).toHaveBeenCalledTimes(2)); // two at a time
    await act(async () => { resumeTestRun(); });
    await new Promise((r) => setTimeout(r, 50));
    expect(svc.testStreams).toHaveBeenCalledTimes(2);
  });

  it('the header Refresh everything starts a server refresh job for every account', async () => {
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Channels + Movies + TV Series. Slowest (~5 min/source).' }));
    });
    expect(svc.startRefreshJob).toHaveBeenCalledTimes(1);
    expect(svc.startRefreshJob).toHaveBeenCalledWith({ mode: 'all', sourceIds: undefined, scope: undefined });
  });

  it('the header Channels refresh scoped to a tab sends only that tab\'s accounts', async () => {
    await renderPage();
    fireEvent.click(tab('Working', 4));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Live channel listings only. Fast (~20s/source).' }));
    });
    const arg = svc.startRefreshJob.mock.calls[0][0];
    expect(arg.mode).toBe('channels');
    expect([...arg.sourceIds].sort()).toEqual([1, 2, 3, 4]);
  });

  it("a server line's Refresh all refreshes only that server", async () => {
    await renderPage();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh all 2 on beta.tv' })); });
    const arg = svc.startRefreshJob.mock.calls[0][0];
    expect(arg.mode).toBe('all');
    expect([...arg.sourceIds].sort()).toEqual([4, 5]);
  });

  it("a row's refresh menu refreshes just that account with the chosen mode", async () => {
    await renderPage();
    fireEvent.click(serverLine('alpha.tv'));
    const row = screen.getByText('u3').closest('[data-source-id]');
    fireEvent.click(within(row).getByRole('button', { name: 'Refresh this account…' }));
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /^Movies/ })); });
    expect(svc.startRefreshJob).toHaveBeenCalledWith({ mode: 'movies', sourceIds: [3], scope: 'u3' });
  });

  it('Map view: a tile per server, Size by choices, and the clicked server opens below', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Map$/ }));
    expect(localStorage.getItem('myiptv:view:v1')).toBe('map');
    expect(screen.getByText('Size by')).toBeTruthy();
    const sizeBy = screen.getByRole('group', { name: 'Size tiles by' });
    expect(within(sizeBy).getAllByRole('button').length).toBeGreaterThan(1);
    const tileFor = (d) => screen.getByRole('button', { name: new RegExp(`^${d.replace('.', '\\.')}`) });
    tileFor('alpha.tv'); tileFor('beta.tv'); tileFor('gamma.tv');
    fireEvent.click(tileFor('beta.tv'));
    expect(screen.getByRole('button', { name: 'Test streams for all 2 accounts on beta.tv' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Test streams for all 3 accounts on alpha.tv' })).toBeNull();
  });

  it('Split view: the server list plus the first server\'s card', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: /^Split$/ }));
    expect(screen.getByLabelText('Filter servers or logins')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^All 3$/ })).toBeTruthy();
    // Exactly one server card is shown, with its own actions.
    expect(screen.getAllByRole('button', { name: /^Test streams for all \d+ accounts? on / })).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Filter servers or logins'), { target: { value: 'u7' } });
    expect(screen.getByRole('button', { name: 'Test streams for all 2 accounts on gamma.tv' })).toBeTruthy();
  });

  it('the chosen view is remembered across mounts', async () => {
    localStorage.setItem('myiptv:view:v1', 'split');
    render(<MyIPTVs />);
    expect(await screen.findByLabelText('Filter servers or logins')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Split$/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('the Top accounts dock renders the ranking and its View button calls onViewChannels', async () => {
    const onViewChannels = vi.fn();
    await renderPage({ onViewChannels });
    const chip = await screen.findByRole('button', { name: /^1\s*93\s*alpha\.tv$/ });
    expect(chip).toBeTruthy();
    expect(screen.getByRole('button', { name: /^2\s*81\s*beta\.tv$/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View channels of u4' }));
    expect(onViewChannels).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
  });

  it('Add IPTV Source opens the global modal', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Add IPTV Source/ }));
    expect(ctx.value.setShowAddModal).toHaveBeenCalledWith(true);
  });

  it('shows an empty state with no sources and an error state when loading fails', async () => {
    svc.getUserSources.mockResolvedValueOnce([]);
    const { unmount } = render(<MyIPTVs />);
    expect(await screen.findByText('No IPTV sources yet')).toBeTruthy();
    expect(screen.queryByText('Loading sources...')).toBeNull();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    unmount();
    svc.getUserSources.mockRejectedValueOnce(new Error('boom'));
    render(<MyIPTVs />);
    expect(await screen.findByText('Failed to load IPTV sources')).toBeTruthy();
    svc.getUserSources.mockResolvedValueOnce(SOURCES);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Retry/ })); });
    expect(await screen.findByText('alpha.tv', { selector: 'b' })).toBeTruthy();
  });

  it('a failing tab that empties out says so instead of showing nothing', async () => {
    svc.getUserSources.mockResolvedValue(SOURCES.filter((s) => s.id !== 5));
    await renderPage();
    fireEvent.click(tab('Failing', 0));
    expect(screen.getByText('Nothing is failing')).toBeTruthy();
  });

  it('reloads the list when the global source revision bumps', async () => {
    const { rerender } = await renderPage();
    ctx.value = { ...ctx.value, sourceListRevision: 1 };
    rerender(<MyIPTVs />);
    await waitFor(() => expect(svc.getUserSources).toHaveBeenCalledTimes(2));
  });
});
