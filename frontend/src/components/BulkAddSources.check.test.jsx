// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/apiClient', () => ({ default: { post: vi.fn() } }));
vi.mock('../services/SSEService', () => ({ registerSession: vi.fn(async () => {}) }));
vi.mock('../services/iptvSourcesService', () => ({
  default: {
    getUserSources: vi.fn(async () => []),
    checkAccount: vi.fn(async (entry) => {
      const days = (d) => Math.floor(Date.now() / 1000) + d * 86400;
      if (entry.username === 'good') return { ok: true, status: 'Active', expDate: days(40), activeConnections: 1, maxConnections: 3, channels: 32596 };
      if (entry.username === 'big') return { ok: true, status: 'Active', expDate: days(10), activeConnections: 0, maxConnections: 6, channels: 900 };
      return { ok: true, status: 'Expired', expDate: 1700000000, activeConnections: 0, maxConnections: 1, channels: null };
    }),
  },
}));

// eslint-disable-next-line import/first
import BulkAddSources from './BulkAddSources';
// eslint-disable-next-line import/first
import iptvSourcesService from '../services/iptvSourcesService';

describe('BulkAddSources "Check accounts"', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it('parses, looks up every account without adding it, and can select only the working ones', async () => {
    render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: {
        value: [
          'http://a.example:8080/get.php?username=good&password=p1&type=m3u_plus',
          'http://b.example:8080/get.php?username=old&password=p2&type=m3u_plus',
        ].join('\n'),
      },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });

    await vi.waitFor(() => expect(screen.getByText(/1\/3 conn · 32,596 ch/)).toBeTruthy());
    expect(screen.getByText(/\(40d\)|\(39d\)/)).toBeTruthy();
    expect(screen.getAllByText(/^Expired$/).length).toBe(1);
    expect(screen.getByText(/expired or failing/)).toBeTruthy();
    expect(iptvSourcesService.checkAccount).toHaveBeenCalledTimes(2);

    // Nothing was added: no session or load request went out.
    const apiClient = (await import('../utils/apiClient')).default;
    expect(apiClient.post).not.toHaveBeenCalled();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Only working' })); });
    expect(screen.getByRole('button', { name: /Add 1 Source/ })).toBeTruthy();
  });

  it('sorts checked accounts, and clicking a sorted row toggles that account', async () => {
    render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: {
        value: ['old', 'good', 'big']
          .map((u, i) => `http://h${i}.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n'),
      },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
    await vi.waitFor(() => expect(screen.getByText(/0\/6 conn/)).toBeTruthy());

    const order = () => screen.getAllByText(/^(old|good|big)$/).map((n) => n.textContent);
    expect(order()).toEqual(['old', 'good', 'big']);

    fireEvent.change(screen.getByLabelText('Sort accounts'), { target: { value: 'conns' } });
    expect(order()).toEqual(['big', 'good', 'old']);
    fireEvent.change(screen.getByLabelText('Sort accounts'), { target: { value: 'expLatest' } });
    expect(order()).toEqual(['good', 'big', 'old']);

    // The first row on screen is now "good"; clicking it must unselect "good".
    const row = (u) => screen.getByText(new RegExp(`^${u}$`)).closest('[role="button"]');
    fireEvent.click(row('good'));
    expect(row('good').className).toMatch(/opacity-60/);
    expect(row('old').className).not.toMatch(/opacity-60/);
  });

  it('"Remove expired" drops only the expired accounts', async () => {
    render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: {
        value: ['old', 'good', 'big']
          .map((u, i) => `http://h${i}.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n'),
      },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
    await vi.waitFor(() => expect(screen.getByText(/0\/6 conn/)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Remove expired (1)' }));
    expect(screen.queryByText(/^old$/)).toBeNull();
    expect(screen.getAllByText(/^(good|big)$/).map((n) => n.textContent)).toEqual(['good', 'big']);
    expect(screen.queryByRole('button', { name: /Remove expired/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Add 2 Sources/ })).toBeTruthy();
  });

  it('the expiry slider hides accounts expiring sooner and leaves them out of the add', async () => {
    render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: {
        value: ['old', 'good', 'big']
          .map((u, i) => `http://h${i}.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n'),
      },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
    await vi.waitFor(() => expect(screen.getByText(/0\/6 conn/)).toBeTruthy());
    const shown = () => screen.queryAllByText(/^(old|good|big)$/).map((n) => n.textContent);

    // good: 40 days left, big: 10 days left, old: expired.
    fireEvent.change(screen.getByLabelText('Minimum days until expiry'), { target: { value: '30' } });
    expect(shown()).toEqual(['good']);
    expect(screen.getByRole('button', { name: /Add 1 Source$/ })).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Minimum days until expiry'), { target: { value: '5' } });
    expect(shown()).toEqual(['good', 'big']);

    fireEvent.click(screen.getByRole('button', { name: '90d' }));
    expect(shown()).toEqual([]);

    fireEvent.change(screen.getByLabelText('Minimum days until expiry'), { target: { value: '0' } });
    expect(shown()).toEqual(['old', 'good', 'big']);

    // Adding at 30+ days starts exactly one load: hidden accounts are not added.
    fireEvent.change(screen.getByLabelText('Minimum days until expiry'), { target: { value: '30' } });
    const apiClient = (await import('../utils/apiClient')).default;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Add 1 Source$/ })); });
    await vi.waitFor(() => expect(apiClient.post.mock.calls.filter(([u]) => u === '/session/create')).toHaveLength(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(apiClient.post.mock.calls.filter(([u]) => u === '/session/create')).toHaveLength(1);
  });

  it('connection boxes come from the results and hide the other accounts from the list and the add', async () => {
    render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: {
        value: ['old', 'good', 'big']
          .map((u, i) => `http://h${i}.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n'),
      },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
    await vi.waitFor(() => expect(screen.getByText(/0\/6 conn/)).toBeTruthy());
    const shown = () => screen.queryAllByText(/^(old|good|big)$/).map((n) => n.textContent);

    // Working accounts: good (3 conn) and big (6 conn); expired "old" offers no box.
    const group = screen.getByRole('group', { name: 'Max connections' });
    const boxes = [...group.querySelectorAll('label')].map((l) => l.textContent);
    expect(boxes).toEqual(['6 conn(1)', '3 conn(1)']);

    fireEvent.click(screen.getByRole('checkbox', { name: /6 conn/ }));
    expect(shown()).toEqual(['big']);
    expect(screen.getByRole('button', { name: /Add 1 Source$/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /3 conn/ }));
    expect(shown()).toEqual(['good', 'big']);
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(shown()).toEqual(['old', 'good', 'big']);
  });

  it('shows a progress bar at the top while checking, then goes away', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    iptvSourcesService.checkAccount.mockImplementationOnce(async () => { await gate; return { ok: true, status: 'Active', expDate: null, maxConnections: 2 }; });
    render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: { value: ['a', 'b'].map((u, i) => `http://h${i}.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n') },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
    await vi.waitFor(() => expect(screen.getByRole('progressbar', { name: 'Accounts checked' }).getAttribute('aria-valuenow')).toBe('1'));
    const bar = screen.getByRole('progressbar', { name: 'Accounts checked' });
    expect(bar.getAttribute('aria-valuemax')).toBe('2');
    expect(bar.closest('.sticky')).toBeTruthy();
    // It is the first thing in the preview, above the list.
    const section = bar.closest('section');
    expect(section.firstElementChild.contains(bar)).toBe(true);

    await act(async () => { release(); await gate; });
    await vi.waitFor(() => expect(screen.queryByRole('progressbar', { name: 'Accounts checked' })).toBeNull());
  });
});
