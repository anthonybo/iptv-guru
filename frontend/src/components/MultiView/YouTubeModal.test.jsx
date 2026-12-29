// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../utils/apiClient', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn(), patch: vi.fn() } }));
import apiClient from '../../utils/apiClient';
import YouTubeModal from './YouTubeModal';

const LOFI = { channelId: 'UC1', name: 'Lofi Girl', handle: '@LofiGirl', avatarUrl: 'http://a', channelUrl: 'http://lofi', isLive: true, description: 'beats' };
const SAVED = [{ id: 1, channelId: 'UC7', name: 'NASA', handle: '@nasa' }, { id: 2, channelId: 'UC8', name: 'Old', customName: 'Mine' }];
let props, saved, post;
beforeEach(() => {
  saved = SAVED;
  post = { '/youtube/resolve': { channel: LOFI }, '/youtube/favorites': { favorite: { id: 3, ...LOFI } }, '/youtube/favorites/check-live': { statuses: [{ channelId: 'UC7', isLive: true }, { channelId: 'UC8', isLive: false }] } };
  apiClient.get.mockImplementation(async (url) => ({ data: url === '/youtube/search' ? { results: [LOFI, { channelId: 'UC2', name: 'Other' }] } : { favorites: saved } }));
  apiClient.post.mockImplementation(async (url) => ({ data: post[url] }));
  apiClient.patch.mockResolvedValue({}); apiClient.delete.mockResolvedValue({});
  props = { isOpen: true, isVisible: true, onPick: vi.fn(async () => true), onAfterPick: vi.fn(), onStatusChange: vi.fn() };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const mount = async (extra) => { const v = render(<YouTubeModal {...props} {...extra} />); await act(async () => {}); return v; };
const tab = (name) => act(async () => { fireEvent.click(screen.getAllByRole('button').find((b) => b.textContent.startsWith(name))); });
const submit = async (text) => {
  const box = screen.getByRole('textbox');
  fireEvent.change(box, { target: { value: text } });
  await act(async () => { fireEvent.submit(box.closest('form')); });
};
const status = () => props.onStatusChange.mock.lastCall[0];

it('resolves a pasted handle and adds it as a tile', async () => {
  await mount();
  await submit(' @LofiGirl ');
  expect(apiClient.post).toHaveBeenCalledWith('/youtube/resolve', { input: '@LofiGirl' });
  expect(status()).toEqual({ kind: 'idle', text: 'LIVE' });
  expect(screen.getByText('beats')).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); });
  expect(props.onPick).toHaveBeenCalledWith({
    id: 'UC1', name: 'Lofi Girl', logo: 'http://a', url: 'http://lofi', sourceId: 0, sourceType: 'youtube', sourceName: 'YouTube', sourceUrl: 'http://lofi',
    sourceUsername: null, sourcePassword: null, sourceMac: null, ytChannelId: 'UC1', ytHandle: '@LofiGirl',
  });
  expect(props.onAfterPick).toHaveBeenCalledTimes(1);
});

it('stays open when the tile was not added', async () => {
  props.onPick.mockResolvedValue(false);
  await mount();
  await submit('@LofiGirl');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); });
  expect(props.onAfterPick).not.toHaveBeenCalled();
});

it.each(['https://youtu.be/x', 'youtube.com/watch?v=1', '@a.b-c', 'UCSJ4gkVC6NrvII8umztf0Ow'])('takes %s as an address', async (input) => {
  await mount();
  await submit(input);
  expect(apiClient.post).toHaveBeenCalledWith('/youtube/resolve', { input });
});

it('searches when a plain name is typed into the address box', async () => {
  await mount();
  await submit('dads gone');
  expect(apiClient.post).not.toHaveBeenCalled();
  expect(apiClient.get).toHaveBeenCalledWith('/youtube/search', { params: { q: 'dads gone', limit: 8 } });
  expect(screen.getByText('Results for "dads gone"')).toBeTruthy();
  expect(screen.getByRole('textbox').value).toBe('dads gone');
  expect(screen.getByText('Other')).toBeTruthy();
  expect(status()).toEqual({ kind: 'idle', text: '2 channels' });
});

it('shows the server\'s own error for both boxes', async () => {
  const err = Object.assign(new Error('x'), { response: { data: { error: 'No such channel' } } });
  await mount();
  apiClient.post.mockRejectedValueOnce(err);
  await submit('@nobody');
  expect(screen.getByText('No such channel')).toBeTruthy();
  expect(status()).toEqual({ kind: 'error', text: 'Error' });
  await tab('Search');
  apiClient.get.mockRejectedValueOnce(new Error('timeout'));
  await submit('abc');
  expect(screen.getByText('timeout')).toBeTruthy();
});

it('saves a channel without adding it', async () => {
  await mount();
  await submit('@LofiGirl');
  await act(async () => { fireEvent.click(screen.getByTitle('Save to favorites')); });
  expect(apiClient.post).toHaveBeenLastCalledWith('/youtube/favorites', { channelId: 'UC1', name: 'Lofi Girl', handle: '@LofiGirl', avatarUrl: 'http://a', channelUrl: 'http://lofi' });
  expect(props.onPick).not.toHaveBeenCalled();
  expect(screen.getByTitle('Saved to favorites').disabled).toBe(true);
});

it('lists saved channels, checks once which are live, renames, removes and plays them', async () => {
  await mount();
  await tab('Favorites');
  const probes = () => apiClient.post.mock.calls.filter((c) => c[0] === '/youtube/favorites/check-live');
  expect(probes()).toEqual([['/youtube/favorites/check-live', { channelIds: ['UC7', 'UC8'] }]]);
  const rows = () => screen.getAllByRole('listitem');
  expect(rows().map((r) => r.textContent)).toEqual(['NNASA@nasa· LIVEAdd', 'MMineOFFLINEAdd']);
  await tab('URL'); await tab('Favorites');
  expect(probes()).toHaveLength(1);
  await act(async () => { fireEvent.click(screen.getByText('refresh ↻')); });
  expect(probes()).toHaveLength(2);

  fireEvent.click(within(rows()[0]).getByTitle('Rename'));
  const box = within(rows()[0]).getByRole('textbox');
  fireEvent.change(box, { target: { value: ' Space ' } });
  await act(async () => { fireEvent.submit(box.closest('form')); });
  expect(apiClient.patch).toHaveBeenCalledWith('/youtube/favorites/1', { customName: 'Space' });
  await act(async () => { fireEvent.click(within(rows()[1]).getByRole('button', { name: 'Add' })); });
  expect(props.onPick.mock.calls[0][0]).toMatchObject({ id: 'UC8', name: 'Mine', url: 'https://www.youtube.com/channel/UC8' });
  await act(async () => { fireEvent.click(within(rows()[0]).getByTitle('Remove favorite')); });
  expect(apiClient.delete).toHaveBeenCalledWith('/youtube/favorites/1');
  expect(rows()).toHaveLength(1);
});

it('says so when nothing is saved, and renders nothing while closed', async () => {
  saved = [];
  await mount();
  await tab('Favorites');
  expect(screen.getByText('No saved YouTube channels yet.')).toBeTruthy();
  cleanup();
  const { container } = await mount({ isOpen: false });
  expect(container.innerHTML).toBe('');
});
