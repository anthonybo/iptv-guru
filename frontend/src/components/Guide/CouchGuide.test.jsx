// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../Toast', () => ({ showToast: vi.fn() }));
vi.mock('../MultiView/slateFonts', () => ({ ensureFontsLoaded: vi.fn() }));
vi.mock('../MultiView/slateData', () => ({ getToken: () => 'tok' }));
vi.mock('../../utils/multiviewManager', () => ({ addToMultiview: vi.fn() }));
// eslint-disable-next-line import/first
import CouchGuide from './CouchGuide';
// eslint-disable-next-line import/first
import { laterTimes } from './ChannelList';

const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();
const json = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
let from;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  const now = Date.now();
  from = laterTimes(now)[0];
  const channels = Array.from({ length: 30 }, (_, i) => ({ key: `k${i}`, number: i + 1, name: `Channel ${i}`, category: i % 2 ? 'Sports' : 'News', epgSourceId: 's', epgChannelId: `c${i}` }));
  global.fetch = vi.fn((url) => {
    if (url.startsWith('/api/guide/lineup')) {
      return json({ channels, guideUpdatedAt: iso(now), window: { to: iso(now + 4 * 60 * MIN) },
        programs: Object.fromEntries(channels.map((c, i) => [c.key, [{ start: iso(now - 10 * MIN), stop: iso(from), title: `Now ${i}` }, { start: iso(from), stop: iso(from + 60 * MIN), title: `Later ${i}` }]])) });
    }
    if (url.startsWith('/api/guide/programs')) return json({ programs: {} });
    return json({ feeds: [{ id: 'xtream_5', sourceId: 9, url: 'http://a.test/5.ts' }] });
  });
});
afterEach(() => { cleanup(); delete window.matchMedia; });
const phone = () => { window.matchMedia = (q) => ({ matches: q.includes('pointer: coarse'), addEventListener() {}, removeEventListener() {} }); };

it('a touch screen gets every channel as a list, and a tap plays one', async () => {
  phone();
  const onChannelSelect = vi.fn();
  render(<CouchGuide onChannelSelect={onChannelSelect} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Channel 20: Now 20' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(30);
  await waitFor(() => expect(onChannelSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'xtream_5', guideKey: 'k20' })));
});

it('shows what is on later, and one category', async () => {
  phone();
  render(<CouchGuide />);
  await screen.findByRole('button', { name: 'Channel 3: Now 3' });
  const times = screen.getByRole('group', { name: 'Time' });
  fireEvent.click(within(times).getAllByRole('button')[1]);
  await screen.findByRole('button', { name: 'Channel 3: Later 3' });
  fireEvent.click(screen.getByRole('tab', { name: /Sports/ }));
  expect(screen.getAllByRole('listitem')).toHaveLength(15);
  fireEvent.click(within(times).getByRole('button', { name: 'On now' }));
  await screen.findByRole('button', { name: 'Channel 3: Now 3' });
});

it('a time past what is loaded fetches more listings', async () => {
  phone();
  render(<CouchGuide />);
  await screen.findByRole('button', { name: 'Channel 3: Now 3' });
  await act(async () => { fireEvent.click(within(screen.getByRole('group', { name: 'Time' })).getAllByRole('button').at(-1)); });
  expect(global.fetch.mock.calls.some(([u]) => u.startsWith('/api/guide/programs'))).toBe(true);
});

it('with a mouse the five-row timeline stays', async () => {
  render(<CouchGuide />);
  await screen.findAllByText('Now 0');
  expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  expect(screen.getByLabelText(/Arrow keys move/)).toBeTruthy();
});
