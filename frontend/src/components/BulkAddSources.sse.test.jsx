// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/apiClient', () => ({
  default: {
    post: vi.fn(async (url) => (url === '/session/create'
      ? { data: { sessionId: 'sess-1' } }
      : { data: { success: true } })),
  },
}));
vi.mock('../services/SSEService', () => ({ registerSession: vi.fn(async () => {}) }));
vi.mock('../services/iptvSourcesService', () => ({ default: { getUserSources: vi.fn(async () => []) } }));

// eslint-disable-next-line import/first
import BulkAddSources from './BulkAddSources';

// A fake EventSource: records listeners so the test can fire a connection
// error (plain Event, no data) or a server `event: error` frame (MessageEvent
// with data), the two things the browser delivers to the 'error' listener.
class FakeEventSource {
  static instances = [];

  constructor(url) {
    this.url = url;
    this.listeners = {};
    this.closed = false;
    this.onmessage = null;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }

  close() { this.closed = true; }

  dispatch(type, event) { (this.listeners[type] || []).forEach((fn) => fn(event)); }
}

const startOneLoad = async (onAllDone) => {
  render(<BulkAddSources onAllDone={onAllDone} />);
  fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), {
    target: { value: 'http://host.example:8080/get.php?username=u1&password=p1&type=m3u_plus' },
  });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Parse/ })); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Add 1 Source/ })); });
  await vi.waitFor(() => expect(FakeEventSource.instances.length).toBe(1));
  return FakeEventSource.instances[0];
};

describe('BulkAddSources progress stream', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ timestamp: new Date().toISOString(), uptime: 100000 }),
    })));
  });
  afterEach(() => { cleanup(); window.sessionStorage.clear(); window.localStorage.removeItem('bulkAddTodo'); vi.unstubAllGlobals(); });

  it('keeps loading through a connection error (no data)', async () => {
    const onAllDone = vi.fn();
    const es = await startOneLoad(onAllDone);

    await act(async () => { es.dispatch('error', new Event('error')); });

    expect(es.closed).toBe(false);
    expect(onAllDone).not.toHaveBeenCalled();

    // The load is still live: a later complete frame finishes it as done.
    await act(async () => {
      es.dispatch('complete', new MessageEvent('complete', { data: JSON.stringify({ type: 'complete', totalChannels: 5 }) }));
    });
    expect(onAllDone).toHaveBeenCalledWith({ done: 1, failed: 0, total: 1 });
  });

  it('fails the row on a server `event: error` frame', async () => {
    const onAllDone = vi.fn();
    const es = await startOneLoad(onAllDone);

    await act(async () => {
      es.dispatch('error', new MessageEvent('error', {
        data: JSON.stringify({ type: 'error', stage: 'channel_error', message: 'Error loading channels: HTTP 512' }),
      }));
    });

    expect(es.closed).toBe(true);
    expect(onAllDone).toHaveBeenCalledWith({ done: 0, failed: 1, total: 1 });
    expect(screen.getAllByText(/HTTP 512/).length).toBeGreaterThan(0);
  });

  it('fails the row on an unnamed data frame with type error', async () => {
    const onAllDone = vi.fn();
    const es = await startOneLoad(onAllDone);

    await act(async () => {
      es.onmessage(new MessageEvent('message', { data: JSON.stringify({ type: 'error', message: 'No IPTV credentials provided' }) }));
    });

    expect(es.closed).toBe(true);
    expect(onAllDone).toHaveBeenCalledWith({ done: 0, failed: 1, total: 1 });
  });
});
