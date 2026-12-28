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
      if (entry.username === 'full') return { ok: true, status: 'Active', expDate: days(90), activeConnections: 1, maxConnections: 1, channels: 100 };
      if (entry.username === 'long') return { ok: true, status: 'Active', expDate: days(800), activeConnections: 0, maxConnections: 1, channels: 100 };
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
  afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.removeItem('bulkAddTodo'); vi.clearAllMocks(); });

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

  it('a list under the batch size still offers Split, for a smaller batch', async () => {
    // 2026-12-11: 75 accounts showed no Split, because it only appeared above the default 100.
    render(<BulkAddSources />);
    const lines = Array.from({ length: 30 }, (_, i) => `http://h0.example:8080/get.php?username=v${i + 1}&password=p&type=m3u_plus`);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), { target: { value: lines.join('\n') } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Parse 30 lines/i })); });
    const box = screen.getByRole('spinbutton', { name: 'Batch size' });
    expect(box.value).toBe('29');
    fireEvent.change(box, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(screen.queryAllByText(/^v\d+$/)).toHaveLength(10);
    expect(screen.getByRole('region', { name: 'To-do list' }).textContent).toMatch(/20 accounts on 1 server/);
  });

  it('a big list splits into a batch and a to-do list by server; batches load back from it', async () => {
    render(<BulkAddSources />);
    // 110 accounts: u1-u30 on h0, u31-u110 on h1.
    const lines = Array.from({ length: 110 }, (_, i) => `http://h${i < 30 ? 0 : 1}.example:8080/get.php?username=u${i + 1}&password=p&type=m3u_plus`);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), { target: { value: lines.join('\n') } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Parse 110 lines/i })); });
    const shown = () => screen.queryAllByText(/^u\d+$/).map((n) => n.textContent);
    expect(shown()).toHaveLength(110);

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Batch size' }), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));
    expect(shown()).toEqual(Array.from({ length: 40 }, (_, i) => `u${i + 1}`));
    expect(screen.getByPlaceholderText(/Paste any mix/).value.split('\n')).toHaveLength(40);
    expect(screen.getByRole('region', { name: 'To-do list' }).textContent).toMatch(/70 accounts on 1 server/);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Load next 40/ })); });
    expect(shown()).toEqual(Array.from({ length: 40 }, (_, i) => `u${i + 41}`));
    expect(screen.getByRole('region', { name: 'To-do list' }).textContent).toMatch(/30 accounts on 1 server/);
  }, 30000); // 110 rows render slowly in jsdom when the whole suite runs at once

  it('"Hide maxed out" hides accounts with every connection in use from the list and the add', async () => {
    render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: { value: ['good', 'full'].map((u, i) => `http://h${i}.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n') },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
    await vi.waitFor(() => expect(screen.getByText(/1\/1 conn/)).toBeTruthy());
    const shown = () => screen.queryAllByText(/^(good|full)$/).map((n) => n.textContent);
    expect(shown()).toEqual(['good', 'full']);
    fireEvent.click(screen.getByRole('checkbox', { name: /Hide maxed out/ }));
    expect(shown()).toEqual(['good']);
    expect(screen.getByRole('button', { name: /Add 1 Source$/ })).toBeTruthy();
  });

  it('the expiry slider reaches the longest-lasting account, past a year', async () => {
    render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: { value: ['good', 'long'].map((u, i) => `http://h${i}.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n') },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
    await vi.waitFor(() => expect(screen.getAllByText(/conn/).length).toBeGreaterThan(1));
    const slider = screen.getByRole('slider', { name: 'Minimum days until expiry' });
    expect(Number(slider.getAttribute('max'))).toBeGreaterThanOrEqual(800);
    fireEvent.click(screen.getByRole('button', { name: '2 yr' }));
    expect(screen.queryAllByText(/^(good|long)$/).map((n) => n.textContent)).toEqual(['long']);
  });

  it('the "at least N connections" slider hides accounts with fewer from the list and the add', async () => {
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

    // Working accounts: good (3 conn) and big (6 conn); the slider goes up to 6, buttons 1+ to 5+.
    const slider = screen.getByRole('slider', { name: 'Minimum connections' });
    expect(slider.getAttribute('max')).toBe('6');
    fireEvent.click(screen.getByRole('button', { name: '4+' }));
    expect(shown()).toEqual(['big']);
    expect(screen.getByRole('button', { name: /Add 1 Source$/ })).toBeTruthy();
    fireEvent.change(slider, { target: { value: '3' } });
    expect(shown()).toEqual(['good', 'big']);
    fireEvent.change(slider, { target: { value: '0' } });
    expect(shown()).toEqual(['old', 'good', 'big']);
  });

  it('a page reload keeps the list, the results and the filters; added accounts come back unticked; cut-off checks can be finished', async () => {
    // 2026-12-10: a reload mid-add lost a checked list of ~300 accounts and 2 waiting picks.
    let release;
    const gate = new Promise((r) => { release = r; });
    const realCheck = iptvSourcesService.checkAccount.getMockImplementation();
    iptvSourcesService.checkAccount.mockImplementation(async (entry, ...rest) => {
      if (entry.username === 'big') await gate; // still in flight when the page "reloads"
      return realCheck(entry, ...rest);
    });
    const first = render(<BulkAddSources />);
    fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
      target: { value: ['good', 'big'].map((u, i) => `http://h${i}.example:8080/get.php?username=${u}&password=p&type=m3u_plus`).join('\n') },
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Check accounts/ })); });
    await vi.waitFor(() => expect(screen.getByText(/1\/3 conn/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '2+' }));
    first.unmount(); // the reload

    // "good" was added before the reload.
    iptvSourcesService.getUserSources.mockResolvedValueOnce([{ id: 1, type: 'xtream', url: 'http://h0.example:8080', username: 'good' }]);
    render(<BulkAddSources />);
    expect(screen.getByPlaceholderText(/Paste any mix/).value).toMatch(/username=good/);
    expect(screen.getByText(/1\/3 conn/)).toBeTruthy(); // its result is back, not re-fetched
    expect(screen.getByRole('slider', { name: 'Minimum connections' }).value).toBe('2');
    await vi.waitFor(() => expect(screen.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === '1 already added')).toBeTruthy());

    // "big" never got its answer: only it is checked again.
    iptvSourcesService.checkAccount.mockClear();
    release();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Finish checking \(1\)/ })); });
    await vi.waitFor(() => expect(screen.getByText(/0\/6 conn/)).toBeTruthy());
    expect(iptvSourcesService.checkAccount.mock.calls.map(([e]) => e.username)).toEqual(['big']);
    expect(screen.getByText(/1\/3 conn/)).toBeTruthy();
    iptvSourcesService.checkAccount.mockImplementation(realCheck);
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
