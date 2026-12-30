// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import apiClient from '../../utils/apiClient';
import { forgetAll } from '../../utils/lastSeen';
import Storage from './Storage';
import { THEMES } from '../../themes/themes';
import { VIEWS } from './looks';
import { blocks, fold, heights } from './measure';

vi.mock('../../utils/apiClient', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));
vi.mock('../../components/Toast', () => ({ showToast: vi.fn() }));

const servers = Array.from({ length: 20 }, (_, i) => ({ name: `server${i}.tv`, bytes: 4e8 - i * 1e7, accounts: 3, channels: 9000, freeable: i === 0 ? 3e8 : 0 }));
const kind = (id, name, kids, at = 'database') => ({ id, name, in: at, kids, bytes: kids.reduce((n, k) => n + k.bytes, 0), freeable: kids.reduce((n, k) => n + (k.freeable || 0), 0) });
const kinds = [kind('channels', 'Live channels', servers), kind('vod', 'Movies and series', [{ name: 'Movie links', bytes: 3e9 }]), kind('search', 'Channel search', [{ name: 'Channel names', bytes: 2e9 }]),
  kind('guide', 'TV guide', [{ name: 'US cable', bytes: 1e8 }]), kind('files', 'App files and the rest', [{ name: 'Logs', bytes: 4e7 }, { name: 'Sports, activity and settings', bytes: 1e7, in: 'database' }], 'folder')];
let data; let job; let prefs;
beforeEach(() => {
  forgetAll(); localStorage.clear(); prefs = {}; job = null;
  data = { computer: 'laptop', bytes: kinds.reduce((n, k) => n + k.bytes, 0), kinds, disk: { bytes: 5e11, free: 2.5e10 }, database: { bytes: 1e10, path: '/db', others: { count: 2, bytes: 6e9 } }, folder: { bytes: 4e7, path: '~/app' },
    clean: { bytes: 3e8, kinds: { empty: { count: 4, bytes: 3e8 } }, auto: true, history: [], job: null } };
  apiClient.get.mockImplementation(async (url) => {
    if (url === '/storage') return { data };
    if (url === '/storage/clean') return { data: { job } };
    if (url === '/storage/tv-server') return { data: { host: 'pi@den', bytes: 1.2e11, free: 1.9e10, lists: 2e6 } };
    const key = decodeURIComponent(url.replace('/ui-prefs/', ''));
    return { data: { value: prefs[key] ?? null } };
  });
  apiClient.put.mockResolvedValue({ data: {} });
  apiClient.post.mockResolvedValue({ data: { ok: true } });
});
afterEach(cleanup);
const open = async () => { const r = render(<Storage />); await screen.findByRole('heading', { name: '300 MB can be freed' }); return r; };

it('every view shows the same sizes, and the choice is saved', async () => {
  await open();
  const views = within(screen.getByRole('group', { name: 'View' }));
  for (const v of VIEWS) {
    fireEvent.click(views.getByRole('button', { name: v.name }));
    expect((await screen.findAllByText('Movies and series')).length).toBeGreaterThan(0); // eslint-disable-line no-await-in-loop
    await waitFor(() => expect(document.body.textContent).toContain('3.0 GB')); // eslint-disable-line no-await-in-loop
  }
  expect(apiClient.put).toHaveBeenLastCalledWith('/ui-prefs/storage.view', { value: 'rings' });
});

it('opens in the view and theme it was left in', async () => {
  prefs = { 'storage.view': 'list', 'storage.theme': 'paper' };
  const { container } = await open();
  expect(await screen.findByRole('table')).toBeTruthy();
  expect(container.querySelector('.sto').dataset.theme).toBe('paper');
  fireEvent.click(screen.getByRole('radio', { name: THEMES[3].name }));
  expect(container.querySelector('.sto').dataset.theme).toBe(THEMES[3].id);
});

it('the list opens to every server', async () => {
  prefs = { 'storage.view': 'list' };
  await open();
  expect(await screen.findByText('server0.tv')).toBeTruthy();
  expect(screen.queryByText('server19.tv')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show 11 smaller ones' }));
  expect(screen.getByText('server19.tv')).toBeTruthy();
});

it('places asks the TV server for itself', async () => {
  prefs = { 'storage.view': 'places' };
  await open();
  expect(await screen.findByText('19.0 GB free of 120 GB')).toBeTruthy();
});

it('freeing space shows how far it is, then what is left', async () => {
  await open();
  job = { done: 1, total: 4 };
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Free 300 MB' })); });
  expect(await screen.findByText('1 of 4')).toBeTruthy();
  job = { ended: 1, freed: 3e8, busy: 0 };
  data = { ...data, clean: { ...data.clean, bytes: 0, kinds: {}, history: [{ at: '2026-12-30T10:00:00Z', byHand: true, freed: 3e8, removed: {} }] } };
  expect(await screen.findByRole('heading', { name: 'Nothing to clean up' }, { timeout: 2500 })).toBeTruthy();
  expect(screen.getByText(/300 MB freed/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Free/ })).toBeNull();
});

it('the switch goes back when it could not be saved', async () => {
  await open();
  apiClient.put.mockRejectedValueOnce(new Error('no'));
  const auto = screen.getByRole('switch');
  await act(async () => { fireEvent.click(auto); });
  await waitFor(() => expect(auto.getAttribute('aria-checked')).toBe('true'));
});

it('someone else’s login is told why it is empty', async () => {
  apiClient.get.mockImplementation(async (url) => { if (url === '/storage') throw Object.assign(new Error('403'), { response: { data: { error: 'Only the owner of this IPTV Guru can see what it stores' } } }); return { data: {} }; });
  render(<Storage />);
  expect((await screen.findByRole('alert')).textContent).toContain('Only the owner');
});

it('blocks and bars are true to size', () => {
  const b = blocks(kinds, 0, 0, 1000, 500);
  const total = kinds.reduce((n, k) => n + k.bytes, 0);
  b.forEach((x) => expect((x.w * x.h) / 500000).toBeCloseTo(x.item.bytes / total, 5));
  const hs = heights([{ bytes: 1000 }, { bytes: 1 }, { bytes: 500 }], 300, 10);
  expect(hs[1]).toBe(10);
  expect(hs.reduce((n, h) => n + h, 0)).toBeCloseTo(300);
  expect(hs[0] / hs[2]).toBeCloseTo(2);
  expect(fold(servers, 5).reduce((n, k) => n + k.bytes, 0)).toBe(kinds[0].bytes);
});
