// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import apiClient from '../../utils/apiClient';
import { forgetAll } from '../../utils/lastSeen';
import { clear, peek } from '../../utils/handOff';
import Dashboard, { VIEWS } from './Dashboard';
import { inShort, needs, top } from './say';
import { pack } from './views/Day';

const go = vi.fn();
vi.mock('../../utils/apiClient', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));
vi.mock('../../contexts/AppContext', () => ({ useAppContext: () => ({ setActiveTab: go }) }));
vi.mock('../../components/Dashboard/AiMatchingPanel', () => ({ default: () => <p>AI switch</p> }));
vi.mock('../../components/Dashboard/CommercialDetectionPanel', () => ({ default: () => <p>Ads learned</p> }));

const H = 36e5; const D = 864e5; const NOW = Date.now();
const side = (name, score = null) => ({ name, short: name.slice(0, 3).toUpperCase(), logo: null, score });
const game = (id, o = {}) => ({ id, name: `${id} away at ${id} home`, sport: 'Hockey', league: 'NHL', at: NOW + 2 * H, live: false, over: false, clock: null, on: null, away: side(`${id} away`), home: side(`${id} home`), ...o });
const accounts = [
  { id: 1, name: 'Den', server: 'alpha.tv', ends: NOW + 2 * D, passed: 5, tested: 5, testedAt: NOW - D, channels: 900, refused: false, updatedAt: NOW, state: 'good' },
  { id: 2, name: null, server: 'alpha.tv', ends: NOW - 3 * D, passed: 0, tested: 5, testedAt: NOW - D, channels: 0, refused: true, updatedAt: null, state: 'over' },
  { id: 3, name: null, server: 'beta.tv', ends: null, passed: 0, tested: 5, testedAt: NOW - D, channels: 1200000, refused: false, updatedAt: NOW, state: 'bad' }
];
let data; let now; let calls;
beforeEach(() => {
  forgetAll(); localStorage.clear(); clear('accounts'); go.mockClear(); calls = [];
  HTMLDialogElement.prototype.showModal = function show() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; this.dispatchEvent(new Event('close')); };
  data = {
    at: NOW,
    accounts: { total: 3, states: { good: 1, part: 0, bad: 1, over: 1, none: 0 }, soon: 1, first: { name: 'Den', ends: NOW + 2 * D }, month: 1, refused: 0, weeks: [1, ...Array(12).fill(0)], channels: { total: 1200900, hd: 5000, uhd: 20, servers: [{ name: 'beta.tv', channels: 1200000 }, { name: 'alpha.tv', channels: 900 }] } },
    games: [game('Live', { live: true, at: NOW - H, clock: '12:40 - P2', away: side('Live away', 3), home: side('Live home', 1) }), game('Soon'), game('Done', { over: true, at: NOW - 4 * H })],
    guide: { channels: 2141, programs: 500000, guides: [{ id: 'a', name: 'US cable', channels: 500, programs: 9, loadedAt: NOW - H, until: null, failed: false }, { id: 'b', name: 'UK', channels: 20, programs: 9, loadedAt: NOW - D, until: null, failed: true }], updates: [{ from: NOW - 2 * H, to: NOW - H, ok: true, partly: false, summary: 'Updated 2 sources' }] },
    busy: [{ at: NOW - 5 * H, n: 40 }, { at: NOW - 30 * H, n: 9 }], storage: { computer: 'laptop', bytes: 1.9e10, disk: { bytes: 5e11, free: 2.5e10 }, free: 2.5e10, leftovers: 9.67e8, auto: true }
  };
  now = { at: NOW, playing: [{ id: 'x', name: 'ESPN', from: 'Den', kind: 'ffmpeg', seconds: 130, bytes: 9e7, mbps: 7.94 }], mbps: 7.94, jobs: [{ id: 'guide', step: 'Loading US cable', done: 0.4 }], server: { up: 7200, memory: 2e8, perMinute: 12, total: 100, errors: 2, failing: [{ endpoint: '/x', total: 9, errors: 2 }] }, people: [{ id: 'p', page: 'multiview', seen: NOW, phone: true }] };
  apiClient.get.mockImplementation(async (url) => {
    calls.push(url);
    if (url === '/dashboard') return { data };
    if (url === '/dashboard/now') return { data: now };
    if (url === '/dashboard/accounts') return { data: accounts };
    return { data: { value: null } };
  });
  apiClient.put.mockResolvedValue({ data: {} });
});
afterEach(cleanup);
const open = async () => { const r = render(<Dashboard />); await screen.findByText(/1 of 3 accounts are working\. 1 game is on now, 1 more to come\./); return r; };

it('opens on Panels: accounts, what needs a hand, games, what plays and what runs', async () => {
  await open();
  expect(screen.getByText('1 account has expired')).toBeTruthy();
  expect(await screen.findByText('ESPN')).toBeTruthy();
  expect(screen.getByText('Den, 2 min')).toBeTruthy();
  expect(screen.getByText('Updating the TV guide')).toBeTruthy();
  expect(screen.getByText('12:40 - P2')).toBeTruthy();
  expect(screen.queryByText('Done away')).toBeNull();
  expect(calls).not.toContain('/dashboard/accounts'); // only when something shows them
});

it('all five views draw, each with what needs a hand, and the choice is saved', async () => {
  await open();
  const views = within(screen.getByRole('group', { name: 'View' }));
  const only = { panels: 'you can watch from', day: 'Guide updates', chain: 'in your accounts', wall: 'Expires this week', games: 'ready to play' };
  for (const v of VIEWS) {
    fireEvent.click(views.getByRole('button', { name: v.name }));
    expect(await screen.findByText(only[v.id])).toBeTruthy(); // eslint-disable-line no-await-in-loop
    expect(screen.getByRole('heading', { name: 'Needs you' })).toBeTruthy();
  }
  expect(apiClient.put).toHaveBeenLastCalledWith('/ui-prefs/dashboard.view', { value: 'games' });
});

it('a line opens its accounts over the page, and leads to My IPTVs with the same ones', async () => {
  await open();
  fireEvent.click(screen.getByText('1 account has expired'));
  const sheet = await screen.findByRole('dialog', { name: 'Expired' });
  expect(await within(sheet).findByText('alpha.tv')).toBeTruthy();
  expect(within(sheet).getAllByRole('listitem')).toHaveLength(1);
  fireEvent.click(within(sheet).getByRole('button', { name: 'Open My IPTVs' }));
  expect(go).toHaveBeenCalledWith('myiptvs');
  expect(peek('accounts')).toBe('expired');
  fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('the wall: one square an account, a filter dims the rest, a provider opens its own', async () => {
  const { container } = await open();
  fireEvent.click(screen.getByRole('button', { name: 'Wall' }));
  const alpha = await screen.findByRole('button', { name: 'alpha.tv, 2 accounts' });
  expect(container.querySelectorAll('.squares i')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: /^Expires this week/ }));
  expect(container.querySelectorAll('.squares i:not(.dim)')).toHaveLength(1);
  fireEvent.click(alpha);
  expect(within(await screen.findByRole('dialog', { name: 'alpha.tv' })).getAllByRole('listitem')).toHaveLength(2);
});

it('the chain opens a step below it', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Chain' }));
  fireEvent.click(await screen.findByRole('button', { name: /^TV guide/ }));
  expect(screen.getByText('20 channels, couldn’t be updated')).toBeTruthy();
});

it('the details are read only once opened, and keep the switches', async () => {
  await open();
  expect(screen.queryByText('AI switch')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Server, AI matching and ad detection' }));
  expect(await screen.findByText('AI switch')).toBeTruthy();
  expect(screen.getByText('Ads learned')).toBeTruthy();
  expect(screen.getByText('Multi-View')).toBeTruthy();
});

it('says so when it can’t be read, and stops asking while the page is hidden', async () => {
  apiClient.get.mockRejectedValue(new Error('Network Error'));
  render(<Dashboard />);
  expect((await screen.findByRole('alert')).textContent).toContain('Network Error');
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  apiClient.get.mockClear();
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(apiClient.get).not.toHaveBeenCalled();
  hidden.mockRestore();
});

it('parts that couldn’t be read are left out', async () => {
  data = { ...data, games: null, guide: null, storage: null, busy: null };
  render(<Dashboard />);
  await screen.findByText(/1 of 3 accounts are working/);
  const views = within(screen.getByRole('group', { name: 'View' }));
  for (const v of VIEWS) { fireEvent.click(views.getByRole('button', { name: v.name })); expect(await screen.findByRole('heading', { name: 'Needs you' })).toBeTruthy(); await waitFor(() => expect(views.getByRole('button', { name: v.name }).getAttribute('aria-pressed')).toBe('true')); } // eslint-disable-line no-await-in-loop
});

it('only what needs a hand is listed', () => {
  expect(needs(data).map((n) => n.id)).toEqual(['soon', 'over', 'bad', 'guide', 'disk']);
  const fine = { accounts: { ...data.accounts, soon: 0, states: { good: 3, part: 0, bad: 0, over: 0, none: 0 } }, guide: { guides: [] }, storage: { ...data.storage, free: 2e11 } };
  expect(needs(fine)).toEqual([]);
  expect(inShort({ ...fine, accounts: { total: 1, states: { good: 1, part: 0 } }, games: [] })).toBe('1 of 1 account is working. No games today.');
});

it('games: live ones first, and rows hold no two at once', () => {
  expect(top(data.games).map((g) => g.id)).toEqual(['Live', 'Soon']);
  const { placed, rows } = pack([game('a', { at: 0 }), game('b', { at: H }), game('c', { at: 3 * H })]);
  expect([rows, placed.map((p) => p.row)]).toEqual([2, [0, 1, 0]]);
});

it('a choice saved to the login wins; one made only in this browser is saved to it', async () => {
  localStorage.setItem('dashboard.theme', 'paper');
  await open();
  await waitFor(() => expect(apiClient.put).toHaveBeenCalledWith('/ui-prefs/dashboard.theme', { value: 'paper' }));
  cleanup();
  const plain = apiClient.get.getMockImplementation();
  apiClient.get.mockImplementation(async (url) => (url === '/ui-prefs/dashboard.theme' ? { data: { value: 'grove' } } : plain(url)));
  const again = await open();
  await waitFor(() => expect(again.container.querySelector('.dash').dataset.theme).toBe('grove'));
});
