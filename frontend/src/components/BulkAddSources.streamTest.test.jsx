// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// When set, stream-test answers wait for it, so a test can see the pass running.
const hold = vi.hoisted(() => ({ streams: null }));
const { REFUSING } = vi.hoisted(() => ({ REFUSING: 'h1.example:8080 started refusing requests, probably rate-limiting this connection. Try again in about 10 min.' }));

vi.mock('../utils/apiClient', () => ({ default: { post: vi.fn() } }));
vi.mock('../services/SSEService', () => ({ registerSession: vi.fn(async () => {}) }));
// Each username is one kind of account, answered for every pass of "Check accounts".
vi.mock('../services/iptvSourcesService', () => {
  const days = (d) => Math.floor(Date.now() / 1000) + d * 86400;
  const active = (cons, max) => ({ ok: true, status: 'Active', expDate: days(40), activeConnections: cons, maxConnections: max, channels: null, channelsPending: true });
  const info = {
    good: active(0, 3),
    novid: active(0, 2),
    busy: active(0, 1),
    slow: active(0, 4),
    old: { ok: true, status: 'Expired', expDate: 1700000000, activeConnections: 0, maxConnections: 1, channels: null },
    nobody: { ok: false, status: 'Invalid login', error: 'Username or password was rejected' },
    down: { ok: false, status: 'Unreachable', error: 'timed out after 15s' },
    cool: { ok: false, status: 'Not checked', error: REFUSING, hostRefusing: REFUSING },
    page3: active(0, 2),
    page0: active(0, 1),
    prog: active(0, 2),
  };
  const stream = {
    good: { stream: 'plays', streamFormat: 'MPEG-TS', streamChannel: 'US: CNN HD' },
    novid: { stream: 'noVideo', streamReason: 'HTTP 403 Forbidden', streamChannel: 'US: CNN HD' },
    // Someone started watching after the lookup: the test saw 1/1 and stayed out.
    busy: { stream: 'notTested', streamReason: 'all connections in use', activeConnections: 1, maxConnections: 1 },
    // The IPTV page's test: five picks through ffprobe.
    page3: {
      stream: 'plays', streamStatus: 'partial', streamPasses: 3, streamSamples: 5,
      streamResults: [
        { name: 'US: CNN HD', status: 'passed', resolution: '1080p' },
        { name: 'UK: BBC One', status: 'failed', error: 'HTTP 403 Forbidden' },
        { name: 'Local 1', status: 'passed', resolution: '720p' },
        { name: 'US: Fox HD', status: 'passed', resolution: 'unknown' },
        { name: 'UK: Sky 1', status: 'failed', error: 'Connection timed out' },
      ],
    },
    page0: {
      stream: 'noVideo', streamStatus: 'failing', streamPasses: 0, streamSamples: 5,
      streamReason: 'Provider rejected stream (HTTP 4xx — IP block / anti-leech)',
      streamResults: [{ name: 'US: CNN HD', status: 'failed', error: 'Provider rejected stream (HTTP 4xx — IP block / anti-leech)' }],
    },
  };
  return {
    default: {
      getUserSources: vi.fn(async () => []),
      checkAccount: vi.fn(async (entry, signal, part, opts) => {
        const u = entry.username;
        if (u === 'prog' && part === 'stream') {
          // Two channels done, the third under way; then held.
          opts.onProgress({ stage: 'listing channels' });
          opts.onProgress({ done: 2, total: 5, channel: 'US: Fox HD' });
          if (hold.streams) await hold.streams;
          return { stream: 'plays', streamPasses: 5, streamSamples: 5, streamStatus: 'healthy' };
        }
        if (/^same/.test(u)) {
          if (part === 'info') return active(0, 2);
          if (part === 'channels') return { channels: 7000, streamPending: true, streamPick: { id: '3500', name: 'US: ABC HD' } };
          // The page's test read this account's own list: its count comes with it.
          return { stream: 'plays', streamFormat: 'MPEG-TS', streamChannel: entry.streamPick ? 'US: ABC HD' : 'US: NBC HD', channels: 7100 };
        }
        if (part === 'info') return info[u];
        if (part === 'channels') {
          if (u === 'slow') return new Promise(() => {}); // still counting: never tested
          return { channels: 500, streamPending: true, streamPick: { id: '250', name: 'US: CNN HD' } };
        }
        if (hold.streams) await hold.streams;
        return stream[u];
      }),
    },
  };
});

// eslint-disable-next-line import/first
import BulkAddSources from './BulkAddSources';

const USERS = /^(good|novid|busy|slow|old|nobody|down|cool|same\d|page\d|prog)$/;
const shown = () => screen.queryAllByText(USERS).map((n) => n.textContent);

async function check(users) {
  render(<BulkAddSources />);
  fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
    target: { value: users.map((u, i) => `http://h${i}.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n') },
  });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
}

describe('BulkAddSources "Check accounts" stream test', () => {
  afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.removeItem('bulkAddTodo'); vi.clearAllMocks(); hold.streams = null; });

  it('shows each row\'s stream result, with the stream pass in the pinned progress bar until it is done', async () => {
    let release;
    hold.streams = new Promise((r) => { release = r; });
    await check(['good', 'novid', 'busy']);

    await vi.waitFor(() => expect(screen.getAllByText('· testing stream…')).toHaveLength(3));
    const bar = screen.getByRole('progressbar', { name: 'Streams tested' });
    expect(bar.getAttribute('aria-valuemax')).toBe('3');
    expect(bar.getAttribute('aria-valuenow')).toBe('0');
    expect(bar.closest('.sticky')).toBeTruthy();

    await act(async () => { release(); });
    await vi.waitFor(() => expect(screen.getByText('· plays')).toBeTruthy());
    expect(screen.getByText('· no video · HTTP 403 Forbidden')).toBeTruthy();
    expect(screen.getByText('· all connections in use, not tested')).toBeTruthy();
    expect(screen.getByText(/1\/1 conn/)).toBeTruthy(); // the newer count from the test replaced the lookup's 0/1
    await vi.waitFor(() => expect(screen.queryByRole('progressbar', { name: 'Streams tested' })).toBeNull());
  });

  it('"Remove not working" drops expired, rejected, unreachable and no-video accounts, and keeps untested ones', async () => {
    await check(['good', 'novid', 'busy', 'slow', 'old', 'nobody', 'down']);
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Remove not working (4)' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Remove expired (1)' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove not working (4)' }));
    // busy was not tested (connections in use), slow is still counting: both stay.
    expect(shown()).toEqual(['good', 'busy', 'slow']);
    expect(screen.queryByRole('button', { name: /Remove not working/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove expired/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Add 3 Sources/ })).toBeTruthy();
  });

  it('"Only working" and the expiry slider leave out an account whose test stream had no video', async () => {
    await check(['good', 'novid']);
    await vi.waitFor(() => expect(screen.getByText('· no video · HTTP 403 Forbidden')).toBeTruthy());

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Only working' })); });
    expect(screen.getByRole('button', { name: /Add 1 Source$/ })).toBeTruthy();
    // Both last 40 more days; only the one that plays passes the slider.
    fireEvent.change(screen.getByLabelText('Minimum days until expiry'), { target: { value: '5' } });
    expect(shown()).toEqual(['good']);
  });
});

describe('BulkAddSources "Check accounts" runs the IPTV page\'s stream test', () => {
  afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.removeItem('bulkAddTodo'); vi.clearAllMocks(); hold.streams = null; });

  it('shows how many of the page\'s five picks played, each channel on hover, and the pass can be stopped', async () => {
    let release;
    hold.streams = new Promise((r) => { release = r; });
    await check(['page3', 'page0']);
    await vi.waitFor(() => expect(screen.getAllByText('· testing stream…')).toHaveLength(2));
    const bar = screen.getByRole('progressbar', { name: 'Streams tested' });
    expect(bar.parentElement.parentElement.querySelector('button').textContent).toBe('Stop');

    await act(async () => { release(); });
    await vi.waitFor(() => expect(screen.getByText('· plays 3/5')).toBeTruthy());
    const partial = screen.getByText('· plays 3/5');
    expect(partial.className).toMatch(/amber/);
    expect(partial.getAttribute('title')).toBe(
      'US: CNN HD: plays (1080p)\nUK: BBC One: HTTP 403 Forbidden\nLocal 1: plays (720p)\nUS: Fox HD: plays\nUK: Sky 1: Connection timed out',
    );
    expect(screen.getByText('· no video 0/5 · Provider rejected stream (HTTP 4xx — IP block / anti-leech)')).toBeTruthy();
  });
});

describe('BulkAddSources "Check accounts" stream test progress', () => {
  afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.removeItem('bulkAddTodo'); vi.clearAllMocks(); hold.streams = null; });

  it('moves the bar and the row per channel while an account is being tested, pulsing until it is done', async () => {
    let release;
    hold.streams = new Promise((r) => { release = r; });
    await check(['prog']);
    await vi.waitFor(() => expect(screen.getByText('· testing streams 2/5…')).toBeTruthy());
    expect(screen.getByText(/prog: channel 3 of 5 \(US: Fox HD\)/)).toBeTruthy();
    const bar = screen.getByRole('progressbar', { name: 'Streams tested' });
    expect(bar.style.width).toBe('40%'); // 2 of 5 channels of the only account
    expect(bar.className).toMatch(/animate-pulse/);
    expect(bar.getAttribute('aria-valuetext')).toBe('0 of 1, prog: channel 3 of 5 (US: Fox HD)');

    await act(async () => { release(); });
    await vi.waitFor(() => expect(screen.getByText('· plays 5/5')).toBeTruthy());
    await vi.waitFor(() => expect(screen.queryByRole('progressbar', { name: 'Streams tested' })).toBeNull());
  });
});

describe('BulkAddSources "Check accounts" on one server', () => {
  afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.removeItem('bulkAddTodo'); vi.clearAllMocks(); });

  it('counts two accounts per server up front; the rest get their count from their own stream test', async () => {
    render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: { value: ['same1', 'same2', 'same3'].map((u) => `http://one.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n') },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
    await vi.waitFor(() => expect(screen.getAllByText('· plays')).toHaveLength(3));
    expect(screen.getAllByText(/7,000 ch/)).toHaveLength(2);
    // The third wasn't counted; its stream test read its own list and brought the count.
    expect(screen.getAllByText(/7,100 ch/)).toHaveLength(1);
    expect(screen.queryByText(/not counted \(same server\)/)).toBeNull();
    const iptvSourcesService = (await import('../services/iptvSourcesService')).default;
    const parts = iptvSourcesService.checkAccount.mock.calls.map(([e, , part]) => `${part}:${e.username}`);
    expect(parts.filter((p) => p.startsWith('channels'))).toEqual(['channels:same1', 'channels:same2']);
  });

  it('an account whose server was refusing reads "Not checked": not failing, and kept by "Remove not working"', async () => {
    await check(['old', 'cool', 'good']);
    await vi.waitFor(() => expect(screen.getByText('· plays')).toBeTruthy());
    const line = screen.getByText(`Not checked · ${REFUSING}`);
    expect(line.className).toMatch(/amber/);
    // old is the only failure; cool is counted apart.
    expect(screen.getByText(/expired or failing/).textContent).toBe('1 working, 1 expired or failing, 1 not checked (server refusing)');

    fireEvent.click(screen.getByRole('button', { name: 'Remove not working (1)' }));
    expect(shown()).toEqual(['cool', 'good']);
  });
});
