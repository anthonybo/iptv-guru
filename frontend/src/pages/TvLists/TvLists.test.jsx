// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../utils/apiClient', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('../../components/Toast', () => ({ showToast: vi.fn() }));
vi.mock('../../components/MultiView/PickerPreview', () => ({ default: ({ channel, onClose, onAdd, onFailed }) => <div role="dialog" aria-label={`Preview of ${channel.name}`}><button onClick={onClose}>Close it</button><button onClick={onFailed}>Feed fails</button>{onAdd && <button onClick={onAdd}>Add this one</button>}</div> }));
/* eslint-disable import/first */
import { forgetAll } from '../../utils/lastSeen';
import apiClient from '../../utils/apiClient';
import { showToast } from '../../components/Toast';
import { forgetTests } from './useFeedTests';
import catalog from '../../services/channelCatalogService';
import TvLists from './TvLists';
import { sortAddresses } from './WatchPanel';

const chan = (id, name, category, more = {}) => ({ id, number: id, name, category, logo: null, own_logo: null, epg_source_id: 'g', epg_channel_id: name, feeds: [], only_chosen: false, feed_count: 4, guide: 'real', now: { title: `${name} show`, stop: 0 }, next: null, ...more });
const mk = (id, name, count) => ({ id, name, logins: [{ id: id * 10, name: '', username: `user${id}`, password: `pass${id}`, last_used: null }], source_ids: null, channel_count: count });
let server;

beforeEach(() => {
  forgetAll();
  localStorage.clear();
  localStorage.setItem('tvLists.view', 'edit');
  forgetTests();
  vi.clearAllMocks();
  server = { lists: [mk(1, 'Den', 2), mk(2, 'Kids', 1)], channels: { 1: [chan(1, 'ESPN', 'Sports'), chan(2, 'CNN', 'News')], 2: [chan(3, 'Nick', 'Kids')] }, oldLogin: false };
  apiClient.get.mockImplementation(async (url, config) => {
    if (url === '/tv-server') return { data: server.tv };
    if (url === '/tv-lists/sent') return { data: { sent: server.sent } };
    if (url === '/tv-lists') return { data: { lists: server.lists, sent: server.sent, addresses: ['http://100.70.1.1:5001', 'http://192.168.1.9:5001'], oldLogin: server.oldLogin } };
    if (url.endsWith('/available')) return server.available ? server.available() : { data: { channels: ['ESPN', 'FS1', 'TNT'].map((n) => ({ key: `g|${n}`, name: n, category: n === 'TNT' ? 'Movies' : 'Sports', feed_count: 9, now: null })) } };
    if (url === '/tv-lists/1/available/feeds') return { data: { feeds: Array.from({ length: server.guideFeeds ?? 3 }, (_, i) => ({ sourceId: 20 + i, id: `f${i}`, name: `Feed ${i}` })) } };
    if (url.endsWith('/feeds')) return { data: { feeds: [{ sourceId: 7, id: 'x1', name: 'US: ESPN HD', account: 'Acme', chosen: false }] } };
    if (url === '/tv-lists/1/always-on') return { data: config?.params?.genre ? { channels: [{ key: `24/7|${config.params.genre}|x`, name: `${config.params.genre} show`, category: '24/7', logo: null, feed_count: 95 }] } : { genres: ['Comedy', 'Drama'] } };
    if (url === '/tv-lists/1/guide') { const at = (min) => new Date(Math.floor(Date.now() / 18e5) * 18e5 + min * 6e4).toISOString(); return { data: { from: at(0), to: at(480), programs: { [server.channels[1][0].id]: [{ title: 'On right now', start: at(-30), stop: at(60) }, { title: 'On later', start: at(60), stop: at(120) }], [server.channels[1][1].id]: [{ title: 'CNN', start: at(0), stop: at(180), placeholder: true }] } } }; }
    if (url === '/guide/lineup') { if (!server.guide) throw new Error('no guide'); return { data: server.guide }; }
    if (url.startsWith('/channel-catalog')) return { data: { rows: server.found || [{ sourceId: 7, id: 'x9', name: 'US: FX HD', sourceName: 'Acme', groupTitle: 'USA' }] } };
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

it('opens as the guide a TV shows, a channel in it can be edited, and the choice of view is kept', async () => {
  localStorage.removeItem('tvLists.view');
  render(<TvLists sources={[]} />);
  const now = await screen.findByText('On right now');
  expect(now.closest('.tvg-p').className).toContain('live');
  expect(screen.getByText('On later').closest('.tvg-p').className).not.toContain('live');
  expect(screen.getByText(/No listings, so the TV shows/)).toBeTruthy();
  const [first] = server.channels[1];
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Edit \\d+ ${first.name}`) }));
  expect(await screen.findByRole('heading', { name: 'Edit channel' }).catch(() => screen.getAllByDisplayValue(first.name))).toBeTruthy();
  fireEvent.click(mine().getByRole('button', { name: 'Edit' }));
  expect(screen.queryByText('On right now')).toBeNull();
  expect(localStorage.getItem('tvLists.view')).toBe('edit');
});

it('chips narrow what can be added to one category', async () => {
  await open();
  const chips = within(screen.getByRole('group', { name: 'Category' }));
  expect(chips.getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Sports', 'Movies', '24/7']);
  fireEvent.click(chips.getByRole('button', { name: 'Movies' }));
  await screen.findByRole('button', { name: 'Add TNT' });
  expect(screen.queryByRole('button', { name: 'Add FS1' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Search channels to add'), { target: { value: 'fs1' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Search all' }));
  await screen.findByRole('button', { name: 'Add FS1' });
});

it('24/7 channels come by genre, and one is added with all its feeds, the tested one first', async () => {
  vi.spyOn(catalog, 'test').mockImplementation(async ([c], { onResult }) => onResult({ ...c, ...(c.sourceId === 21 ? { status: 'ok', resolution: '720p' } : { status: 'failed' }) }));
  await open();
  fireEvent.click(screen.getByRole('button', { name: '24/7' }));
  await screen.findByRole('button', { name: 'Add Comedy show' });
  expect(screen.queryByRole('button', { name: 'Add FS1' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Drama' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Test Drama show' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Test Drama show' }).textContent).toBe('720p'));
  fireEvent.click(screen.getByRole('button', { name: 'Add Drama show' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/tv-lists/1/channels', { channels: [{ name: 'Drama show', logo: null, category: '24/7', feeds: [{ sourceId: 21, id: 'f1' }, { sourceId: 20, id: 'f0' }, { sourceId: 22, id: 'f2' }] }] }));
});

it('finds any feed by name and adds it by account and id', async () => {
  await open();
  fireEvent.change(screen.getByLabelText('Search channels to add'), { target: { value: 'FX' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Add US: FX HD' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/tv-lists/1/channels', { channels: [{ name: 'US: FX HD', logo: undefined, category: 'USA', feeds: [{ sourceId: 7, id: 'x9' }] }] }));
});

const reelz = (sourceId) => ({ sourceId, id: 'r', name: 'US | Reelz', host: 'p.invalid', sourceName: 'http://p.invalid:8080', groupTitle: 'USA' });
const search = async (word) => { fireEvent.change(screen.getByLabelText('Search channels to add'), { target: { value: word } }); await screen.findByText('Feeds on your accounts'); };

it('a found feed can be tested, or all of them in turn; the answer shows on its row', async () => {
  server.found = [reelz(7), reelz(8), reelz(9)];
  const asked = [];
  vi.spyOn(catalog, 'test').mockImplementation(([copy], { onResult }) => new Promise((done) => { asked.push({ copy, answer: (r) => { onResult({ ...copy, ...r }); done({}); } }); }));
  await open();
  await search('reelz');
  fireEvent.click(await screen.findByRole('button', { name: 'Test US | Reelz on account 8' }));
  expect(asked.map((a) => a.copy)).toEqual([{ sourceId: 8, channelId: 'r' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Test US | Reelz on account 7' })); // while the first runs: it waits
  expect(asked.length).toBe(1);
  expect(screen.getByText('Waiting to test')).toBeTruthy();
  await act(async () => asked[0].answer({ status: 'ok', resolution: '1080p' }));
  expect(screen.getByText('Plays in 1080p')).toBeTruthy();
  await act(async () => asked[1].answer({ status: 'failed', error: 'HTTP 403' }));
  expect(screen.getByText('HTTP 403')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Test all 3' }));
  expect(screen.getByText('2 to go')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  await act(async () => asked[2].answer({ status: 'ok' }));
  expect(asked.length).toBe(3);
  expect(screen.getByRole('button', { name: 'Test all 3' })).toBeTruthy();
});

it('testing a Guide channel tries its feeds until one plays, and adding it puts that feed first', async () => {
  const asked = [];
  vi.spyOn(catalog, 'test').mockImplementation(async ([c], { onResult }) => { asked.push(c.sourceId); onResult({ ...c, ...(c.sourceId === 21 ? { status: 'ok', resolution: '720p' } : { status: 'failed', error: 'HTTP 403' }) }); });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Test FS1' }));
  await waitFor(() => expect(screen.getAllByText('Plays in 720p')).toHaveLength(2)); // on the row, and along the bottom
  expect(screen.getByRole('button', { name: 'Test FS1' }).textContent).toBe('720p');
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.getAllByText('Plays in 720p')).toHaveLength(1);
  expect(asked).toEqual([20, 21]);
  fireEvent.click(screen.getByRole('button', { name: 'Add FS1' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/tv-lists/1/channels', { channels: [{ key: 'g|FS1', feeds: [{ sourceId: 21, id: 'f1' }] }] }));
});

it('a Guide channel whose first six feeds fail says so, and the next test goes on from there', async () => {
  server.guideFeeds = 8;
  const asked = [];
  vi.spyOn(catalog, 'test').mockImplementation(async ([c], { onResult }) => { asked.push(c.sourceId); onResult({ ...c, status: 'failed', error: 'x' }); });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Test FS1' }));
  await screen.findAllByText('None of the first 6 feeds played');
  expect(screen.getByRole('button', { name: 'Test FS1' }).textContent).toBe('Failed');
  fireEvent.click(screen.getByRole('button', { name: 'Test FS1' }));
  await screen.findAllByText('None of its 8 best feeds played');
  expect(asked).toEqual([20, 21, 22, 23, 24, 25, 26, 27]);
});

it('previewing a Guide channel moves on to its next feed when one fails, and adds the one on screen', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Preview TNT' }));
  await screen.findByRole('dialog', { name: 'Preview of Feed 0' });
  fireEvent.click(screen.getByRole('button', { name: 'Feed fails' }));
  await screen.findByRole('dialog', { name: 'Preview of Feed 1' });
  fireEvent.click(screen.getByRole('button', { name: 'Add this one' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/tv-lists/1/channels', { channels: [{ key: 'g|TNT', feeds: [{ sourceId: 21, id: 'f1' }] }] }));
});

it('a preview opens one feed, can add it, and closes when that account is tested', async () => {
  server.found = [reelz(7), reelz(8)];
  const test = vi.spyOn(catalog, 'test').mockResolvedValue({});
  await open();
  await search('reelz');
  fireEvent.click(await screen.findByRole('button', { name: 'Preview US | Reelz on account 7' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Add this one' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/tv-lists/1/channels', { channels: [{ name: 'US | Reelz', logo: undefined, category: 'USA', feeds: [{ sourceId: 7, id: 'r' }] }] }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Test US | Reelz on account 8' })));
  expect(screen.getByRole('dialog')).toBeTruthy(); // another account: both can go on
  fireEvent.click(screen.getByRole('button', { name: 'Test US | Reelz on account 7' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(test).toHaveBeenCalledTimes(1); // not until the preview has let go of the account
  await waitFor(() => expect(test).toHaveBeenCalledTimes(2), { timeout: 4000 });
});

it('when the Guide cannot be loaded it says so, and tries again when asked', async () => {
  server.available = () => { throw new Error('too slow'); };
  render(<TvLists />);
  expect((await screen.findByRole('alert')).textContent).toContain('too slow');
  expect(screen.queryByText(/has no channels yet/)).toBeNull();
  server.available = null;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('button', { name: 'Add FS1' });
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

it('a list can have several logins, made up or typed, and one that is refused stays on screen', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Watch on a TV' }));
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull(); // the only one
  fireEvent.click(screen.getByRole('button', { name: 'Add a login' }));
  const user = screen.getByLabelText('Username'); const pass = screen.getByLabelText('Password');
  expect(user.value).toMatch(/^[a-z]+\d\d$/);
  expect(pass.value).toMatch(/^[a-z2-9]{10}$/);
  const was = [user.value, pass.value];
  fireEvent.click(screen.getByRole('button', { name: 'Random password' }));
  expect(pass.value).not.toBe(was[1]);
  expect(user.value).toBe(was[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Random username' }));
  fireEvent.change(screen.getByLabelText(/Who or what/), { target: { value: 'Gran' } });
  fireEvent.change(user, { target: { value: 'gran' } });
  apiClient.post.mockRejectedValueOnce({ response: { data: { error: 'That username is taken' } } });
  fireEvent.click(screen.getByRole('button', { name: 'Add login' }));
  await waitFor(() => expect(showToast).toHaveBeenCalledWith('That username is taken', 'error'));
  expect(user.value).toBe('gran');
  server.lists[0].logins.push({ id: 11, name: 'Gran', username: 'gran2', password: 'pw12', last_used: null });
  fireEvent.click(await screen.findByRole('button', { name: 'Add login' }));
  await screen.findByRole('region', { name: 'Gran' });
  expect(apiClient.post).toHaveBeenLastCalledWith('/tv-lists/1/logins', { name: 'Gran', username: 'gran', password: pass.value });
  expect(screen.queryByLabelText('Username')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Change Gran' }));
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'tele1' } });
  expect(screen.getByText(/stop working until you type the new one/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(apiClient.patch).toHaveBeenCalledWith('/tv-lists/1/logins/11', { name: 'Gran', username: 'gran2', password: 'tele1' }));
  const gran = within(await screen.findByRole('region', { name: 'Gran' }));
  fireEvent.click(gran.getByRole('button', { name: 'Delete' }));
  fireEvent.click(gran.getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith('/tv-lists/1/logins/11'));
});

it('with a TV server, a new login shows how far it is, and says when a TV can use it', async () => {
  server.sent = { state: 'sent', at: null };
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Watch on a TV' }));
  expect(await screen.findByText('Your TV server is up to date.')).toBeTruthy();
  expect(screen.queryByText(/must reach this computer/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Change Login 1' }));
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'tele1' } });
  server.sent = { state: 'sending', at: null };
  server.lists[0].logins[0].password = 'tele1';
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const card = within(await screen.findByRole('region', { name: 'Login 1' }));
  expect(await card.findByText('Sending it to your TV server…')).toBeTruthy();
  expect(card.getByText(/this login won't work on a TV/)).toBeTruthy();
  server.sent = { state: 'sent', at: null };
  expect(await card.findByText(/You can sign in with this on your TV now/, {}, { timeout: 2000 })).toBeTruthy();
});

it('the TV server is installed, turned off and removed from the page, and a failure is said', async () => {
  server.tv = { setUp: false, own: true, job: null };
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'TV server' }));
  fireEvent.change(await screen.findByLabelText(/How to reach it/), { target: { value: 'pi@den' } });
  server.tv = { ...server.tv, job: { what: 'install', steps: 4, done: 1, step: 'Connecting', error: null } };
  apiClient.post.mockResolvedValue({ data: { job: server.tv.job } });
  fireEvent.click(screen.getByRole('button', { name: 'Install' }));
  expect(await screen.findByText('Connecting…')).toBeTruthy();
  expect(apiClient.post).toHaveBeenLastCalledWith('/tv-server/install', { host: 'pi@den', port: 8090 });
  server.tv = { setUp: true, own: true, host: 'pi@den', port: 8090, enabled: true, addresses: [], job: null, computer: { running: true, installed: true, temperature: 41, server: { ready: 2, channels: 3, memory: 73400320, since: Date.now(), guideAt: Date.now() } } };
  expect(await screen.findByText('On and working', {}, { timeout: 2500 })).toBeTruthy();
  expect(screen.getByText('2 of 3')).toBeTruthy();
  for (const [name, path] of [['Turn off', 'off'], ['Uninstall', 'uninstall']]) {
    apiClient.post.mockClear();
    server.tv = { ...server.tv, job: { what: path, steps: 1, done: 0, step: 'x', error: 'It said no' } };
    apiClient.post.mockResolvedValue({ data: { job: server.tv.job } });
    fireEvent.click(screen.getByRole('button', { name }));
    expect(apiClient.post).not.toHaveBeenCalled(); // asks first
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(`/tv-server/${path}`, undefined));
    expect(await screen.findByText('It said no')).toBeTruthy();
  }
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

it('the first visit shows the list on a TV: the Guide\'s channels, under the name being typed', async () => {
  server.lists = [];
  const t = Date.now(), on = (title) => [{ title, start: new Date(t - 6e5).toISOString(), stop: new Date(t + 6e5).toISOString() }];
  server.guide = { channels: ['Local 5', 'ESPN', 'Quiet'].map((n) => ({ key: n, name: n, logo: `http://l.invalid/${n}.png` })), programs: { 'Local 5': on('Morning'), ESPN: on('First Take') } };
  const { container } = render(<TvLists />);
  await screen.findByText('First Take');
  expect([...container.querySelectorAll('.tvs-row b')].map((b) => b.textContent)).toEqual(['ESPN', 'Local 5']);
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Bedroom' } });
  expect(container.querySelector('.tvs-title').textContent).toBe('Bedroom');
  fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }));
  const rolled = screen.getByLabelText('Name').value;
  expect(rolled).not.toBe('Bedroom');
  expect(rolled.length).toBeGreaterThan(3);
  expect(container.querySelector('.tvs-title').textContent).toBe(rolled); // and nothing is made until asked
  expect(server.lists).toEqual([]);
});

it('offers the home address before the Tailscale one', () => expect(sortAddresses(['http://100.100.1.1:5001', 'http://100.10.1.1:5001', 'http://10.0.0.2:5001'])).toEqual(['http://100.10.1.1:5001', 'http://10.0.0.2:5001', 'http://100.100.1.1:5001']));
