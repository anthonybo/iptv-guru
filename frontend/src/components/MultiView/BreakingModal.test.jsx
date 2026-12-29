// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ getToken: vi.fn(), tokenNeedsRefresh: vi.fn(), refreshAuthToken: vi.fn(), redirectToLogin: vi.fn() }));
vi.mock('../../utils/authToken', () => auth);
import BreakingModal from './BreakingModal';

const CH = { id: 'c1', sourceId: 5, name: 'US | CBS LA (KCAL)', url: 'http://k', sourceName: 'Main', matched_hint: 'KCAL 9' };
const FIRE = { title: 'Brush fire', type: 'fire', confidence: 'high', location: 'LA', summary: 'Spreading', channel_hints: ['KCAL 9', 'KTLA'], channels: [CH], sources: ['https://reddit.com/r/x'] };
let streams, props;
class FakeEventSource {
  constructor(url) { this.url = url; this.on = {}; this.closed = false; streams.push(this); }
  addEventListener(t, f) { this.on[t] = f; }
  close() { this.closed = true; }
}
const send = (type, data, es = streams.at(-1)) => act(async () => es.on[type](data === undefined ? {} : { data: JSON.stringify(data) }));

beforeEach(() => {
  streams = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  auth.getToken.mockReturnValue('tok'); auth.tokenNeedsRefresh.mockReturnValue(false); auth.refreshAuthToken.mockResolvedValue('new');
  props = { isOpen: true, onPick: vi.fn(async () => true), onAfterPick: vi.fn(), onStatusChange: vi.fn() };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const mount = async (extra) => { const v = render(<BreakingModal {...props} {...extra} />); await act(async () => {}); return v; };
const status = () => props.onStatusChange.mock.lastCall[0];

it('streams progress, then shows the events and closes the stream', async () => {
  await mount();
  expect(streams.map((s) => s.url)).toEqual(['/api/breaking-events/stream?token=tok']);
  expect(status()).toEqual({ kind: 'working', text: 'Synthesizing…' });
  await send('source_start', { source: 'reddit' });
  await send('source_ok', { source: 'reddit', count: 50, ms: 1240 });
  await send('source_err', { source: 'gdelt', error: 'HTTP 429 Too Many', ms: 10 });
  expect(document.body.textContent).toContain('Reddit50 · 1.2s');
  expect(document.body.textContent).toContain('GDELT429 rate');
  await send('source_start', { source: 'grounding' });
  expect(document.body.textContent).toContain('AI Web Search');
  await send('synthesis_start');
  expect(screen.getByText('Synthesizing with LLM…')).toBeTruthy();
  await send('matching_start');
  expect(screen.getByText('Matching channels…')).toBeTruthy();
  await send('complete', { events: [FIRE], source: 'llm', elapsedMs: 900, cachedAt: Date.now() - 125000 });
  expect(streams[0].closed).toBe(true);
  expect(document.body.textContent).toContain('AI · 900ms');
  expect(document.body.textContent).toContain('Updated 2m ago');
  expect(screen.getByRole('listitem').textContent).toContain('🔥Brush fireFIRE· highLASpreadingUS | CBS LA (KCAL)KTLA?why?');
  expect(status()).toEqual({ kind: 'idle', text: '1 live · AI' });
});

it('plays a matched channel and carries the station name without its number for later searches', async () => {
  await mount();
  await send('complete', { events: [FIRE] });
  await act(async () => { fireEvent.click(screen.getByTitle('Play US | CBS LA (KCAL) (matched "KCAL 9")')); });
  expect(props.onPick).toHaveBeenCalledWith({ id: 'c1', sourceId: 5, name: 'US | CBS LA (KCAL)', url: 'http://k', logo: null, sourceType: null, sourceName: 'Main', searchQuery: 'KCAL' });
  expect(props.onAfterPick).toHaveBeenCalledTimes(1);
});

it.each([['KCAL-9 LA', 'KCAL LA'], ['FOX 11 LA', 'FOX LA'], ['ABC7 LA', 'ABC LA'], ['ESPN 2', 'ESPN 2'], ['FOX NEWS', 'FOX NEWS'], ['CBS Sports 1', 'CBS Sports 1']])(
  'searches %s as %s when the catalog does not have it', async (hint, searchQuery) => {
    props.onPick.mockResolvedValue(false);
    await mount();
    await send('complete', { events: [{ ...FIRE, channel_hints: [hint], channels: [] }] });
    await act(async () => { fireEvent.click(screen.getByTitle(`Search "${hint}" — not in your catalog yet`)); });
    expect(props.onPick).toHaveBeenCalledWith(expect.objectContaining({ id: null, sourceId: null, name: hint, url: null, searchQuery }));
    expect(props.onAfterPick).not.toHaveBeenCalled();
  });

it('shows saved events at once and keeps them when the refresh finds nothing', async () => {
  await mount();
  await send('cached', { events: [FIRE], source: 'db-cache' });
  expect(screen.getByText('Brush fire')).toBeTruthy();
  expect(screen.getByText('Searching live sources for new events…')).toBeTruthy();
  await send('complete', { events: [], source: 'empty' });
  expect(screen.getByText('Brush fire')).toBeTruthy();
  expect(screen.getByText('CACHED')).toBeTruthy();
});

it('opens and closes the sources of an event', async () => {
  await mount();
  await send('complete', { events: [FIRE] });
  fireEvent.click(screen.getByText('why?'));
  expect(screen.getByText('↗ reddit.com/r/x').href).toBe('https://reddit.com/r/x');
  expect(screen.getByText('All hints: KCAL 9 · KTLA')).toBeTruthy();
  fireEvent.click(screen.getByText('less'));
  expect(screen.queryByText('↗ reddit.com/r/x')).toBeNull();
});

it('Refresh forces a new pull', async () => {
  await mount();
  await send('complete', { events: [] });
  expect(screen.getByText('Nothing on the radar.')).toBeTruthy();
  expect(status()).toEqual({ kind: 'idle', text: 'Quiet' });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Refresh' })); });
  expect(streams[1].url).toBe('/api/breaking-events/stream?force=1&token=tok');
  expect(status()).toEqual({ kind: 'working', text: 'Refreshing…' });
});

it('reconnects once with a new token when the connection drops, then gives up', async () => {
  await mount();
  auth.getToken.mockReturnValue('new');
  await send('error');
  expect(streams[0].closed).toBe(true);
  expect(streams.map((s) => s.url)).toEqual(['/api/breaking-events/stream?token=tok', '/api/breaking-events/stream?token=new']);
  await send('error');
  expect(streams).toHaveLength(2);
  expect(screen.getByText('Connection lost — try Refresh.')).toBeTruthy();
});

it('shows the server\'s own error without reconnecting', async () => {
  await mount();
  await send('error', { error: 'LLM quota' });
  expect(screen.getByText('LLM quota')).toBeTruthy();
  expect(streams).toHaveLength(1);
  expect(auth.refreshAuthToken).not.toHaveBeenCalled();
});

it('goes to the login page when the session cannot be renewed', async () => {
  auth.tokenNeedsRefresh.mockReturnValue(true);
  auth.refreshAuthToken.mockResolvedValue(null);
  await mount();
  expect(auth.tokenNeedsRefresh).toHaveBeenCalledWith(60);
  expect(auth.redirectToLogin).toHaveBeenCalledTimes(1);
  expect(streams).toHaveLength(0);
});

it('closes the stream when the drawer closes', async () => {
  const { unmount } = await mount();
  unmount();
  expect(streams[0].closed).toBe(true);
});

it('leaves no timer behind when it closes while loading, or while the session is renewed', async () => {
  vi.useFakeTimers();
  const first = await mount();
  expect(vi.getTimerCount()).toBe(1);
  first.rerender(<BreakingModal {...props} isOpen={false} />);
  expect(vi.getTimerCount()).toBe(0);
  expect(streams[0].closed).toBe(true);
  cleanup();

  let renew;
  auth.tokenNeedsRefresh.mockReturnValue(true);
  auth.refreshAuthToken.mockReturnValue(new Promise((r) => { renew = r; }));
  const second = await mount();
  second.unmount();
  await act(async () => renew('new'));
  expect(streams).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['US | CBS LA (KCAL)', 'KTLA'])('marks %s as picking while it is added', async (name) => {
  let done;
  props.onPick.mockReturnValue(new Promise((r) => { done = r; }));
  await mount();
  await send('complete', { events: [FIRE] });
  const chip = (n) => screen.getByText(n).closest('button');
  await act(async () => { fireEvent.click(chip(name)); });
  expect(['US | CBS LA (KCAL)', 'KTLA'].filter((n) => chip(n).className.includes('cursor-wait'))).toEqual([name]);
  await act(async () => done(false));
  expect(chip(name).className).not.toContain('cursor-wait');
});
