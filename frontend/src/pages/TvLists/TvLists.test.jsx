// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../utils/apiClient', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../../components/Toast', () => ({ showToast: vi.fn() }));
/* eslint-disable import/first */
import apiClient from '../../utils/apiClient';
import { showToast } from '../../components/Toast';
import TvLists from './TvLists';
import { sortAddresses } from './ListPanels';

const chan = (id, name, category, more = {}) => ({ id, number: id, name, category, logo: null, own_logo: null, epg_source_id: 'g', epg_channel_id: name, feeds: [], only_chosen: false, feed_count: 4, guide: 'real', now: { title: `${name} show`, stop: 0 }, next: null, ...more });
const mk = (id, name, count) => ({ id, name, username: `user${id}`, password: `pass${id}`, source_ids: null, channel_count: count, last_used: null });
let server;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  server = { lists: [mk(1, 'Den', 2), mk(2, 'Kids', 1)], channels: { 1: [chan(1, 'ESPN', 'Sports'), chan(2, 'CNN', 'News')], 2: [chan(3, 'Nick', 'Kids')] }, oldLogin: false };
  apiClient.get.mockImplementation(async (url) => {
    if (url === '/tv-lists') return { data: { lists: server.lists, addresses: ['http://100.70.1.1:5001', 'http://192.168.1.9:5001'], oldLogin: server.oldLogin } };
    if (url.endsWith('/available')) return { data: { channels: ['ESPN', 'FS1', 'TNT'].map((n) => ({ key: `g|${n}`, name: n, category: n === 'TNT' ? 'Movies' : 'Sports', feed_count: 9, now: null })) } };
    if (url.endsWith('/feeds')) return { data: { feeds: [{ sourceId: 7, id: 'x1', name: 'US: ESPN HD', account: 'Acme', chosen: false }] } };
    if (url.startsWith('/channel-catalog')) return { data: { rows: [{ sourceId: 7, id: 'x9', name: 'US: FX HD', sourceName: 'Acme', groupTitle: 'USA' }] } };
    const id = Number(/\/tv-lists\/(\d+)$/.exec(url)?.[1]);
    return { data: { list: server.lists.find((l) => l.id === id), channels: server.channels[id] } };
  });
  for (const m of ['post', 'patch', 'put', 'delete']) apiClient[m].mockResolvedValue({ data: { added: 1, ids: [9], ok: true } });
});
afterEach(cleanup);
const open = async () => { render(<TvLists sources={[{ id: 7, name: 'Acme' }, { id: 8, name: 'Other' }]} />); await screen.findByText('CNN show'); await screen.findByRole('button', { name: 'Add FS1' }); };
const mine = () => within(screen.getByRole('region', { name: 'Den' }));

it('shows the open list, and what can still be added to it', async () => {
  await open();
  expect(screen.queryByRole('button', { name: 'Add ESPN' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add FS1' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/tv-lists/1/channels', { channels: [{ key: 'g|FS1' }] }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Add all 1' })[0]);
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(2));
});

it('finds any feed by name and adds it by account and id', async () => {
  await open();
  fireEvent.change(screen.getByLabelText('Search channels to add'), { target: { value: 'FX' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Add US: FX HD' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/tv-lists/1/channels', { channels: [{ name: 'US: FX HD', logo: undefined, category: 'USA', feeds: [{ sourceId: 7, id: 'x9' }] }] }));
});

it('each list is its own: opening the other shows its channels and its login', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: /^Kids/ }));
  await screen.findByText('Nick show');
  expect(screen.queryByText('CNN show')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Watch on a TV' }));
  expect(screen.getByText('user2')).toBeTruthy();
  expect(screen.getByText('http://192.168.1.9:5001')).toBeTruthy();
});

it('arrow keys move a channel at once, and the order is saved with its new category', async () => {
  await open();
  server.channels[1] = [chan(2, 'CNN', 'Sports', { number: 1 }), chan(1, 'ESPN', 'Sports', { number: 2 })];
  fireEvent.keyDown(screen.getByRole('button', { name: /^Move CNN/ }), { key: 'ArrowUp' });
  expect(mine().queryByRole('heading', { name: 'News' })).toBeNull();
  await waitFor(() => expect(apiClient.put).toHaveBeenCalledWith('/tv-lists/1/order', { ids: [1, 2], move: { id: 2, category: 'Sports' } }));
});

it('a change that can not be saved goes back to what it was, and says so', async () => {
  await open();
  apiClient.post.mockRejectedValue({ response: { data: { error: 'No room' } } });
  fireEvent.click(screen.getByRole('button', { name: 'Remove CNN' }));
  expect(mine().queryByText('CNN show')).toBeNull();
  await waitFor(() => expect(mine().getByText('CNN show')).toBeTruthy());
  expect(showToast).toHaveBeenCalledWith('Not saved: No room', 'error');
});

it('changes are saved one after another, in the order they were made', async () => {
  await open();
  let finish;
  apiClient.post.mockImplementationOnce(() => new Promise((r) => { finish = () => r({ data: {} }); }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove CNN' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove ESPN' }));
  await act(async () => {});
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith('/tv-lists/1/remove', { ids: [1] }));
});

it('edits a channel: its name, and a feed to try first', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Edit ESPN' }));
  const name = screen.getByLabelText('Name on the TV');
  fireEvent.change(name, { target: { value: 'Sports One' } });
  fireEvent.blur(name);
  await waitFor(() => expect(apiClient.patch).toHaveBeenCalledWith('/tv-lists/1/channels/1', { name: 'Sports One' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Use first' }));
  await waitFor(() => expect(apiClient.patch).toHaveBeenLastCalledWith('/tv-lists/1/channels/1', { feeds: [{ sourceId: 7, id: 'x1' }] }));
});

it('asks before deleting a list', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'List settings' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete list' }));
  expect(apiClient.delete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Delete list' }));
  await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith('/tv-lists/1'));
});

it('with no lists yet, it makes one or brings over the old login', async () => {
  server.lists = []; server.oldLogin = true;
  render(<TvLists />);
  fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Bedroom' } });
  fireEvent.click(screen.getByRole('button', { name: 'Make the list' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/tv-lists', { name: 'Bedroom' }));
  apiClient.post.mockResolvedValue({ data: { listId: 1, added: 17, missing: ['x'] } });
  fireEvent.click(screen.getByRole('button', { name: 'Bring it over' }));
  await waitFor(() => expect(showToast).toHaveBeenCalledWith('17 channels brought over, 1 no longer exist'));
});

it('offers the home address before the Tailscale one', () => expect(sortAddresses(['http://100.100.1.1:5001', 'http://100.10.1.1:5001', 'http://10.0.0.2:5001'])).toEqual(['http://100.10.1.1:5001', 'http://10.0.0.2:5001', 'http://100.100.1.1:5001']));
