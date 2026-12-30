// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../utils/apiClient', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('../../components/Toast', () => ({ showToast: vi.fn() }));
/* eslint-disable import/first */
import { forgetAll } from '../../utils/lastSeen';
import apiClient from '../../utils/apiClient';
import { showToast } from '../../components/Toast';
import Guides from './Guides';
import { grouped, KINDS, regionOf } from './kinds';
import { ago, doing, history, until, week } from './say';

const soon = (h) => new Date(Date.now() + h * 36e5).toISOString();
const guide = (id, title, more = {}) => ({ id, name: `${title} src`, title, country: 'us', url: `https://epgshare01.online/${id}.xml.gz`, builtIn: true, enabled: true, off: false, removed: false, channels: 700, programs: 5000, used: 600, inGuide: 90, bytes: 5e6, checkedAt: soon(-1), loadedAt: soon(-3), until: soon(200), logos: [], error: null, ...more });
let server;
beforeEach(() => {
  forgetAll();
  vi.clearAllMocks();
  server = {
    sources: [guide('a', 'US cable'), guide('b', 'My guide', { builtIn: false, country: null, url: 'https://x.invalid/g.xml', used: 40, addedAt: soon(-5) }), guide('c', 'Tiny', { used: 1 }), guide('d', 'Dead one', { enabled: false, name: 'zz' })],
    options: [{ url: 'https://epgshare01.online/pl.xml.gz', title: 'Poland', country: 'pl', kind: 'country', adds: 236, bytes: 9e6 }, { url: 'https://iptv-epg.org/files/epg-pl.xml.gz', title: 'Poland', country: 'pl', kind: 'country', adds: null, bytes: null }, { url: 'https://epgshare01.online/kayo.xml.gz', title: 'Kayo Sports', country: 'au', kind: 'sports', adds: 0, bytes: 1e6 }, { url: 'https://iptv-epg.org/files/epg-fr.xml.gz', title: 'France', country: 'fr', adds: null, bytes: null }],
    sync: { running: null, runs: [], lastCheckedAt: soon(-1) }
  };
  apiClient.get.mockImplementation(async () => ({ data: server }));
  for (const m of ['post', 'patch', 'delete']) apiClient[m].mockResolvedValue({ data: { id: 'new' } });
});
afterEach(cleanup);
const open = async () => { render(<Guides />); await screen.findByRole('heading', { name: 'Your guides' }); };
const yours = () => within(screen.getByRole('region', { name: 'Your guides' }));
const offers = () => within(screen.getByRole('region', { name: 'Add a guide' }));

it('shows the guides in use with how many of your channels each serves; rarely used ones apart, ones nobody chose not at all', async () => {
  await open();
  const names = yours().getAllByRole('switch').map((s) => s.getAttribute('aria-label'));
  expect(names).toEqual(['Use US cable', 'Use My guide', 'Use Tiny']);
  expect(yours().getByText('Hardly used')).toBeTruthy();
  expect(yours().getByText('600')).toBeTruthy();
  expect(yours().getByText(/added 5 h ago/)).toBeTruthy();
  fireEvent.click(yours().getByRole('button', { name: 'Newest first' }));
  expect(yours().getAllByRole('switch')[0].getAttribute('aria-label')).toBe('Use My guide');
});

it('adds a guide on offer, found by name', async () => {
  await open();
  // what adds the most first, and one row for a country with two guides
  expect(offers().getByRole('button', { name: 'For you' }).getAttribute('aria-pressed')).toBe('true');
  apiClient.post.mockResolvedValue({ data: { url: 'x', channels: 300, used: 240, added: 236, until: soon(100), sample: ['TVP 1'], logos: [] } });
  fireEvent.click(offers().getByRole('button', { name: /^Poland/ })); // looking is not adding
  await offers().findByText('TVP 1');
  expect(offers().getByRole('group', { name: 'Guides for Poland' }).textContent).toBe('EPG ShareIPTV-EPG.org');
  expect(apiClient.post.mock.calls.map((c) => c[0])).toEqual(['/epg-sources/check']);
  fireEvent.click(offers().getByRole('button', { name: 'Sports' }));
  expect(offers().getByText('Kayo Sports')).toBeTruthy();
  expect(offers().queryByText('Poland')).toBeNull();
  fireEvent.click(offers().getByRole('button', { name: 'Europe' }));
  expect(offers().getByText('France')).toBeTruthy();
  fireEvent.change(offers().getByRole('searchbox'), { target: { value: 'fra' } });
  expect(offers().queryByText('Poland')).toBeNull();
  fireEvent.click(offers().getByRole('button', { name: /^France/ }));
  apiClient.post.mockImplementation(async (to) => { // it can be added before it has been read
    if (to !== '/epg-sources') return new Promise(() => {});
    server.sources.push(guide('new', 'France', { builtIn: false, used: null, loadedAt: null, addedAt: soon(0) }));
    return { data: { id: 'new' } };
  });
  fireEvent.click(offers().getByRole('button', { name: 'Add France' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/epg-sources', { url: 'https://iptv-epg.org/files/epg-fr.xml.gz', name: undefined }));
  await waitFor(() => expect(showToast).toHaveBeenCalledWith('France added'));
  // on top, and one press takes it back
  expect(yours().getAllByRole('switch')[0].getAttribute('aria-label')).toBe('Use France');
  fireEvent.click(yours().getByRole('button', { name: 'Undo' }));
  expect(apiClient.delete).toHaveBeenCalledWith('/epg-sources/new');
  await waitFor(() => expect(yours().queryByRole('button', { name: 'Undo' })).toBeNull());
  fireEvent.change(offers().getByRole('searchbox'), { target: { value: 'zzz' } });
  expect(offers().getByText(/No guide called "zzz"/)).toBeTruthy();
});

it('your own link: reads it, says what is in it, and adds it under the name given', async () => {
  await open();
  fireEvent.click(offers().getByRole('button', { name: /Your own guide/ }));
  const box = offers().getByRole('textbox', { name: 'Link to the guide' });
  apiClient.post.mockRejectedValueOnce({ response: { data: { error: 'There is no file at that address (404)' } } });
  fireEvent.change(box, { target: { value: 'https://x.invalid/nope.xml' } });
  fireEvent.click(offers().getByRole('button', { name: 'Check' }));
  expect((await offers().findByRole('alert')).textContent).toBe('There is no file at that address (404)');

  let answer;
  apiClient.post.mockReturnValueOnce(new Promise((r) => { answer = r; }));
  fireEvent.paste(box, { clipboardData: { getData: () => ' https://x.invalid/canada-sports.xml.gz ' } }); // a pasted link is read at once
  expect(offers().getByRole('status').textContent).toMatch(/Reading it/);
  await act(async () => { answer({ data: { url: 'https://x.invalid/canada-sports.xml.gz', channels: 112, used: 64, added: 50, until: soon(100), sample: ['TSN 1', 'TSN 2'], logos: [] } }); });
  expect(offers().getByText('64')).toBeTruthy();
  expect(offers().getByText(/50 of them without a guide now/)).toBeTruthy();
  expect(offers().getByText('TSN 1, TSN 2')).toBeTruthy();
  expect(offers().getByLabelText('Name').value).toBe('canada sports');
  fireEvent.change(offers().getByLabelText('Name'), { target: { value: 'Canada' } });
  fireEvent.click(offers().getByRole('button', { name: 'Add to my guides' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith('/epg-sources', { url: 'https://x.invalid/canada-sports.xml.gz', name: 'Canada' }));
  await waitFor(() => expect(offers().queryByLabelText('Name')).toBeNull());
});

it('turns one off at once, and back to how it was when that is refused', async () => {
  await open();
  apiClient.patch.mockRejectedValueOnce({ response: { data: { error: 'No' } } });
  const sw = yours().getByRole('switch', { name: 'Use US cable' });
  fireEvent.click(sw);
  expect(apiClient.patch).toHaveBeenCalledWith('/epg-sources/a', { enabled: false });
  await waitFor(() => expect(showToast).toHaveBeenCalledWith('No', 'error'));
  await waitFor(() => expect(yours().getByRole('switch', { name: 'Use US cable' }).getAttribute('aria-checked')).toBe('true'));
});

it('opens to the details; removing asks first; only your own can be renamed', async () => {
  await open();
  fireEvent.click(yours().getByRole('button', { name: /US cable/ }));
  expect(yours().getByText('Channels in the file')).toBeTruthy();
  expect(yours().queryByLabelText('Name')).toBeNull();
  fireEvent.click(yours().getByRole('button', { name: 'Update now' }));
  expect(apiClient.post).toHaveBeenCalledWith('/epg-sources/a/refresh');
  fireEvent.click(yours().getAllByRole('button', { name: 'Remove' })[0]);
  expect(apiClient.delete).not.toHaveBeenCalled();
  fireEvent.click(within(yours().getByRole('group', { name: 'Remove it and its listings?' })).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith('/epg-sources/a'));
});

it('says what an update is doing, on the guide it is about; one waiting its turn and one that failed say so', async () => {
  server.sync.running = { step: 'Downloading US cable src', progress: 0.4 };
  server.sources.push(guide('n', 'Newest', { loadedAt: null, used: null, until: null }), guide('f', 'Broken', { error: 'HTTP 500', errorAt: soon(-2) }));
  await open();
  expect(yours().getByText('Downloading US cable')).toBeTruthy();
  expect(yours().getByText('Downloading it now')).toBeTruthy();
  expect(yours().getByText('Next, after the update that is running now')).toBeTruthy();
  expect(yours().getByText(/Last update failed 2 h ago: HTTP 500\. The listings from before are still in use/)).toBeTruthy();
  expect(yours().getByRole('button', { name: 'Updating' }).disabled).toBe(true);
});

it('a page that cannot load says so and can be tried again', async () => {
  apiClient.get.mockRejectedValueOnce(new Error('offline'));
  render(<Guides />);
  await screen.findByText('offline');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('heading', { name: 'Your guides' });
});

it('says times and days plainly', () => {
  const now = new Date('2026-12-29T18:00:00').getTime(); // a Tuesday
  expect([ago(null, now), ago(now - 2e4, now), ago(now - 5 * 6e4, now), ago(now - 5 * 36e5, now), ago(now - 72 * 36e5, now)]).toEqual(['never', 'just now', '5 min ago', '5 h ago', '3 days ago']);
  expect([until(null, now), until(now - 1, now), until(now + 48 * 36e5, now), until(now + 240 * 36e5, now)]).toEqual(['No listings yet', 'Its listings have run out', 'Listings until Thursday', 'Listings until Jan 8']);
  expect(week(now + 2.5 * 864e5, now).map((d) => d.day + (d.covered ? '+' : ''))).toEqual(['T+', 'W+', 'T+', 'F', 'S', 'S', 'M']);
  expect(doing({ step: 'Loading A B', progress: 0.5 }, [{ id: 1, name: 'B', title: 'b!' }, { id: 2, name: 'A B', title: 'ab!' }])).toEqual({ id: 2, text: 'Loading ab!', done: 0.5 });
  expect(history([{ finished_at: 'x', sources: [{ name: 'A', status: 'loaded', programs: 1200, seconds: 4 }, { name: 'B', status: 'failed' }] }, { sources: [{ name: 'A', status: 'unchanged' }] }], { name: 'A' })).toEqual([{ at: 'x', ok: true, text: '1,200 listings loaded in 4 s' }]);
});

it('every guide on offer has a place under the headings', async () => {
  const { default: catalog } = await import('../../../../backend/config/guide_catalog.json');
  expect(catalog.filter((o) => !o.kind && !regionOf[o.country]).map((o) => o.title)).toEqual([]);
  const rows = grouped(catalog);
  const placed = KINDS.slice(1).flatMap((k) => k.list(rows).map((r) => r.key));
  expect(placed.length).toBe(rows.length);
  expect(new Set(placed).size).toBe(rows.length);
});

it('coming back shows the guides at once, then what is new', async () => {
  await open();
  cleanup();
  let answer;
  apiClient.get.mockReturnValueOnce(new Promise((r) => { answer = r; }));
  render(<Guides />);
  expect(yours().getByRole('switch', { name: 'Use US cable' })).toBeTruthy(); // before any answer
  await act(async () => { answer({ data: { ...server, sources: [guide('z', 'Fresh one')] } }); });
  expect(yours().getAllByRole('switch').map((s) => s.getAttribute('aria-label'))).toEqual(['Use Fresh one']);
});
