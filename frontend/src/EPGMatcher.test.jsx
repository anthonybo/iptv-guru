// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from 'axios';
import apiClient from './utils/apiClient';
import EPGMatcher from './EPGMatcher';

vi.mock('axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('./utils/apiClient', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const channel = {
  id: 'xtream_541950', tvgId: 'ReelzChannel.us', name: 'US| Reelz HD', logo: 'l.png',
  url: 'http://x/1', groupTitle: 'Movies', sourceId: 7
};
const now = Date.now();
const iso = (min) => new Date(now + min * 60000).toISOString();
const guide = {
  success: true, matchSource: 'bundled',
  channel: { id: 'reelz.us', name: 'Reelz', icon: 'i.png', source_name: 'EPG One', source_id: 3 },
  programs: [
    { id: 1, title: 'Cops', description: 'On the beat', start: iso(-30), stop: iso(30) },
    { id: 2, title: 'Later Show', description: 'After', start: iso(30), stop: iso(90) }
  ]
};
const results = [
  { id: 'b.us', name: 'Bravo', source_name: 'S1', source_id: 1, score: 120, program_count: 5 },
  { channelId: 'reelz.us', display_name: 'Reelz', source_name: 'S2', source_id: 2, score: 180, programCount: 2, current_program: { title: 'Cops', start: iso(-30), stop: iso(30) } },
  { id: 'a.us', name: 'Alpha', source_name: 'S1', source_id: 1, score: 90, program_count: 50 },
  { id: 'c'.repeat(40), name: 'Charlie', source_id: 1, score: 140 }
];

const json = (body, ok = true, status = 200) => ({ ok, status, statusText: 'x', json: async () => body });
const names = () => [...document.querySelectorAll('li button span.truncate.font-medium')].map((n) => n.textContent);
const input = () => screen.getByPlaceholderText('Search EPG channels…');
const calls = (fn) => fn.mock.calls.map(([url]) => String(url).replace(/_t=\d+/, '_t=T'));

// Parents must pass a stable matchedChannels: the {} default is a new object each render and refetches forever.
const matched = {};
const show = async (props = {}) => {
  const view = render(<EPGMatcher sessionId="S1" selectedChannel={channel} onEpgMatch={onEpgMatch} matchedChannels={matched} {...props} />);
  await act(async () => {});
  return view;
};
const search = async (term) => {
  fireEvent.change(input(), { target: { value: term } });
  await act(async () => { fireEvent.submit(input().closest('form')); });
  await waitFor(() => expect(screen.queryByText('Scanning EPG sources')).toBeNull());
};

// The guide scrolls to what is on 0.1 s after it loads; jsdom has no scrollIntoView.
Element.prototype.scrollIntoView = vi.fn();
let onEpgMatch, events;
const note = (e) => events.push([e.type, e.detail]);
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onEpgMatch = vi.fn();
  events = [];
  window.addEventListener('refreshMatchedChannels', note);
  window.addEventListener('epgMatchUpdated', note);
  global.fetch = vi.fn(async () => json({ sources: [{ id: 1, name: 'S1' }, { id: 2, name: 'S2' }] }));
  apiClient.get.mockResolvedValue({ status: 200, headers: {}, data: { success: true, channel: null, programs: [] } });
  apiClient.post.mockResolvedValue({ data: { success: true } });
  axios.get.mockResolvedValue({ data: { results } });
});
afterEach(() => {
  cleanup();
  window.removeEventListener('refreshMatchedChannels', note);
  window.removeEventListener('epgMatchUpdated', note);
  vi.restoreAllMocks(); vi.clearAllMocks();
});

describe('opening a channel', () => {
  it('asks for the guide by the database channel id, never the tvg hint', async () => {
    await show();
    expect(calls(apiClient.get)).toEqual(['/epg/S1?channelId=xtream_541950']);
    expect(calls(fetch)).toEqual(['/api/epg/S1/sources?_t=T']);
  });

  it('fills the search with the name minus its country prefix, and offers five guesses', async () => {
    await show();
    expect(input().value).toBe('Reelz HD');
    const chips = [...screen.getByText('Try').parentElement.querySelectorAll('button')].map((b) => b.textContent);
    expect(chips).toEqual(['Reelz HD', 'ReelzChannel.us', 'reelz hd', 'reelz', 'reelz.us']);
  });

  it('shows the matched guide: badge, what is on now, then the rest', async () => {
    apiClient.get.mockResolvedValue({ status: 200, headers: {}, data: guide });
    await show();
    expect(screen.getByText('PROVIDER')).toBeTruthy();
    expect(screen.getByText('Source: EPG One • ID: reelz.us')).toBeTruthy();
    expect(document.querySelector('[data-current-program="true"]').textContent).toContain('CopsON NOW');
    expect(screen.getAllByText(/Cops/)).toHaveLength(1);
    expect(screen.getByText('Later Show')).toBeTruthy();
    expect(screen.getByText('Save to Guide')).toBeTruthy();
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' }));
  });

  it('shows the reason when the guide cannot be loaded', async () => {
    apiClient.get.mockRejectedValue(Object.assign(new Error('boom'), { response: { status: 500 } }));
    await show();
    expect(screen.getByText('Error: boom (Status: 500)')).toBeTruthy();
  });

  it('compact mode shows only the guide', async () => {
    apiClient.get.mockResolvedValue({ status: 200, headers: {}, data: guide });
    await show({ compactMode: true });
    expect(screen.getByText('Later Show')).toBeTruthy();
    expect(screen.queryByPlaceholderText('Search EPG channels…')).toBeNull();
    expect(screen.queryByText('Dummy EPG')).toBeNull();
  });
});

describe('the EPG sources', () => {
  it('starts the session when the list is missing, then asks again', async () => {
    const queue = [json({}, false, 404), json({}, false, 404), json({}), json({ sources: [{ id: 1, name: 'A' }] })];
    fetch.mockImplementation(async () => queue.shift());
    await show();
    expect(fetch.mock.calls.map(([u, o]) => [u.replace(/_t=\d+/, '_t=T'), o?.body])).toEqual([
      ['/api/epg/S1/sources?_t=T', undefined], ['/api/epg/S1/sources?_t=T', undefined],
      ['/api/epg/init', '{"sessionId":"S1"}'], ['/api/epg/S1/sources?_t=T', undefined]
    ]);
  });

  it('refetches 2 s after refreshEpgSources, once for a burst', async () => {
    await show();
    vi.useFakeTimers();
    act(() => { for (let i = 0; i < 3; i++) window.dispatchEvent(new Event('refreshEpgSources')); });
    await act(async () => { vi.advanceTimersByTime(1999); });
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});

describe('searching', () => {
  it('asks the session search and lists by backend score', async () => {
    await show();
    await search('reelz & co');
    expect(calls(axios.get)).toEqual(['/api/epg/S1/search?term=reelz%20%26%20co&_t=T']);
    expect(names()).toEqual(['Reelz', 'Charlie', 'Bravo', 'Alpha']);
    expect(screen.getAllByText('Best Match')).toHaveLength(1);
    expect(screen.getByText('c'.repeat(24) + '…')).toBeTruthy();
    expect([...document.querySelectorAll('[title^="Match strength"]')].map((n) => n.title)).toEqual([
      'Match strength 3/3 (score 180)', 'Match strength 2/3 (score 140)',
      'Match strength 1/3 (score 120)', 'Match strength 1/3 (score 90)'
    ]);
  });

  it('sorts by name or by programs, and filters', async () => {
    await show();
    await search('x1');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'name' } });
    expect(names()).toEqual(['Alpha', 'Bravo', 'Charlie', 'Reelz']);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'programs' } });
    expect(names()).toEqual(['Alpha', 'Bravo', 'Reelz', 'Charlie']);
    fireEvent.change(screen.getByPlaceholderText('Filter…'), { target: { value: 'reelz' } });
    expect(names()).toEqual(['Reelz']);
    fireEvent.change(screen.getByPlaceholderText('Filter…'), { target: { value: 'zzz' } });
    expect(screen.getByText('Filter hides every result')).toBeTruthy();
  });

  it('without scores an exact name comes first, then a leading one, then one inside', async () => {
    axios.get.mockResolvedValue({ data: { results: ['ACC', 'The Fox', 'Fox Two', 'Fox'].map((name) => ({ id: name, name })) } });
    await show();
    await search('fox');
    expect(names()).toEqual(['Fox', 'Fox Two', 'The Fox', 'ACC']);
  });

  it('a suggestion searches for itself', async () => {
    await show();
    await act(async () => { fireEvent.click(screen.getByText('reelz.us')); });
    expect(calls(axios.get)).toEqual(['/api/epg/S1/search?term=reelz.us&_t=T']);
  });

  it('says why a search failed', async () => {
    axios.get.mockRejectedValue(new Error('Request failed with status code 404'));
    await show();
    await search('reelz');
    expect(calls(axios.get)).toEqual(['/api/epg/S1/search?term=reelz&_t=T']);
    expect(screen.getByText('Search failed: Request failed with status code 404')).toBeTruthy();
    expect(screen.queryByText(/No matches/)).toBeNull();
  });

  it('without a session, starts one and searches in it', async () => {
    fetch.mockImplementation(async (url) => json(url.includes('create-and-register') ? { sessionId: 'NEW' } : { sources: [{ id: 1, name: 'A' }] }));
    await show({ sessionId: null });
    await search('reelz');
    expect(calls(axios.get)).toEqual(['/api/epg/NEW/search?term=reelz&_t=T']);
    expect(calls(fetch).filter((u) => /null|undefined/.test(u))).toEqual([]);
  });
});

describe('matching', () => {
  const m3u = { id: 'xtream_541950', name: 'US| Reelz HD', logo: 'l.png', url: 'http://x/1', group: 'Movies', sourceId: 7 };

  it('saves the database channel id, announces it, and leaves onEpgMatch alone', async () => {
    await show();
    await search('reelz');
    apiClient.get.mockClear();
    await act(async () => { fireEvent.click(screen.getByText('Best Match')); });
    expect(apiClient.post.mock.calls).toEqual([['/epg/S1/match', {
      epgChannel: { id: 'reelz.us', name: 'Reelz', icon: null, source_name: 'S2', source_id: 2 }, m3uChannel: m3u
    }]]);
    expect(events).toEqual([
      ['refreshMatchedChannels', null],
      ['epgMatchUpdated', { iptvChannelId: 'xtream_541950', epgChannelId: 'reelz.us' }]
    ]);
    expect(calls(apiClient.get)).toEqual(['/epg/S1?channelId=xtream_541950']);
    expect(screen.getByText('Successfully matched US| Reelz HD to Reelz from S2')).toBeTruthy();
    expect(names()).toEqual([]);
    expect(onEpgMatch).not.toHaveBeenCalled();
  });

  it('falls back to the tvg hint only when the channel has no id', async () => {
    await show({ selectedChannel: { ...channel, id: undefined } });
    await search('reelz');
    await act(async () => { fireEvent.click(screen.getByText('Best Match')); });
    expect(apiClient.post.mock.calls[0][1].m3uChannel.id).toBe('ReelzChannel.us');
  });

  it('attaches a dummy guide under the channel name', async () => {
    await show();
    await act(async () => { fireEvent.click(screen.getByText('Dummy EPG')); });
    expect(apiClient.post.mock.calls).toEqual([['/epg/S1/match', {
      epgChannel: { id: 'dummy_xtream_541950', name: 'US| Reelz HD', icon: 'l.png', source_name: 'Dummy EPG', source_id: 'dummy' },
      m3uChannel: m3u, useDummyEpg: true
    }]]);
    expect(screen.getByText('Dummy EPG attached')).toBeTruthy();
    expect(events).toEqual([
      ['refreshMatchedChannels', null],
      ['epgMatchUpdated', { iptvChannelId: 'xtream_541950', epgChannelId: 'dummy' }]
    ]);
    expect(onEpgMatch).not.toHaveBeenCalled();
  });

  it('says why a match could not be saved', async () => {
    apiClient.post.mockRejectedValue(Object.assign(new Error('x'), { response: { data: { error: 'Session not found' } } }));
    await show();
    await act(async () => { fireEvent.click(screen.getByText('Dummy EPG')); });
    expect(screen.getByText('Failed to add dummy EPG: Session not found')).toBeTruthy();
  });

  it('saves a matched channel to the guide', async () => {
    apiClient.get.mockResolvedValue({ status: 200, headers: {}, data: guide });
    await show();
    await act(async () => { fireEvent.click(screen.getByText('Save to Guide')); });
    expect(apiClient.post.mock.calls).toEqual([['/epg/S1/match', {
      epgChannel: { id: 'reelz.us', name: 'Reelz', icon: 'i.png', source_name: 'EPG One', source_id: 3 },
      m3uChannel: m3u, useDummyEpg: false
    }]]);
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(onEpgMatch).not.toHaveBeenCalled();
  });
});
