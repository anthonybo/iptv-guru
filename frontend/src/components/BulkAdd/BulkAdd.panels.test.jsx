// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Regression cover for BulkAddSources' panels after the split into
// components/BulkAdd/* (EditPanel → PreviewPanel → ProgressPanel, driven by
// useBulkLoadQueue). The other BulkAddSources.*.test.jsx files cover account
// checks and the SSE error paths; this one covers the panels themselves.

const api = vi.hoisted(() => ({ post: vi.fn() }));
const sources = vi.hoisted(() => ({ list: [] }));
vi.mock('../../utils/apiClient', () => ({ default: api }));
vi.mock('../../services/SSEService', () => ({ registerSession: vi.fn(async () => {}) }));
vi.mock('../../services/iptvSourcesService', () => ({ default: { getUserSources: vi.fn(async () => sources.list) } }));

// eslint-disable-next-line import/first
import BulkAddSources from '../BulkAddSources';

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

  dispatch(type, data) {
    (this.listeners[type] || []).forEach((fn) => fn(new MessageEvent(type, { data: JSON.stringify(data) })));
  }
}

const TWO = [
  'http://alpha.example:8080/get.php?username=ann&password=p1&type=m3u_plus',
  'http://beta.example:8080/get.php?username=ben&password=p2&type=m3u_plus',
].join('\n');

const paste = (text) => fireEvent.change(screen.getByPlaceholderText(/Paste any mix/), { target: { value: text } });
const parse = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Parse/ })); });
const previewRow = (user) => screen.getByText(user, { selector: 'span' }).closest('[role="button"]');
const loadCalls = () => api.post.mock.calls.filter(([url]) => url === '/load');

describe('BulkAddSources panels', () => {
  let sessionN;
  beforeEach(() => {
    sessionN = 0;
    sources.list = [];
    api.post.mockReset().mockImplementation(async (url) => (url === '/session/create'
      ? { data: { sessionId: `sess-${++sessionN}` } }
      : { data: { success: true } }));
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ timestamp: new Date().toISOString(), uptime: 1 }) })));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('Parse shows a preview with one row per account and the add button counts them', async () => {
    render(<BulkAddSources />);
    paste(TWO);
    expect(screen.getByRole('button', { name: /^Parse 2 lines/ })).toBeTruthy();
    await parse();
    expect(screen.getByRole('heading', { name: 'Preview' })).toBeTruthy();
    expect(previewRow('ann')).toBeTruthy();
    expect(previewRow('ben')).toBeTruthy();
    expect(within(previewRow('ann')).getByText(/alpha\.example/)).toBeTruthy();
    expect(within(previewRow('ben')).getByText('New')).toBeTruthy();
    const counts = screen.getByRole('heading', { name: 'Preview' }).parentElement;
    expect(counts.textContent).toMatch(/2 new/);
    expect(counts.textContent).toMatch(/2 total/);
    expect(screen.getByRole('button', { name: 'Add 2 Sources' })).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled(); // parsing adds nothing
  });

  it('removing a row drops it from the preview and the add; clicking a row unselects it', async () => {
    render(<BulkAddSources />);
    paste(TWO);
    await parse();
    fireEvent.click(within(previewRow('ann')).getByRole('button', { name: 'Remove from list' }));
    expect(screen.queryByText('ann', { selector: 'span' })).toBeNull();
    expect(previewRow('ben')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add 1 Source' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Preview' }).parentElement.textContent).toMatch(/1 total/);

    fireEvent.click(previewRow('ben'));
    const add = screen.getByRole('button', { name: /^Add/ });
    expect(add.disabled).toBe(true);
    fireEvent.click(previewRow('ben'));
    expect(screen.getByRole('button', { name: 'Add 1 Source' }).disabled).toBe(false);
  });

  it('an account already in My IPTVs is marked and left unselected', async () => {
    sources.list = [{ id: 9, type: 'xtream', url: 'http://alpha.example:8080', username: 'ann', channel_count: 1234 }];
    render(<BulkAddSources />);
    paste(TWO);
    await parse();
    await vi.waitFor(() => expect(within(previewRow('ann')).getByText('Already added')).toBeTruthy());
    expect(within(previewRow('ann')).getByText(/1,234 ch/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Preview' }).parentElement.textContent).toMatch(/1 already added/);
    expect(screen.getByRole('button', { name: 'Add 1 Source' })).toBeTruthy();
  });

  it('Add starts the queue: a session and a /load per account, and the progress panel lists each row', async () => {
    const onAllDone = vi.fn();
    const onBulkProgressChange = vi.fn();
    render(<BulkAddSources onAllDone={onAllDone} onBulkProgressChange={onBulkProgressChange} />);
    paste(TWO);
    await parse();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add 2 Sources' })); });
    await vi.waitFor(() => expect(FakeEventSource.instances.length).toBe(2));

    expect(api.post.mock.calls.filter(([url]) => url === '/session/create')).toHaveLength(2);
    expect(loadCalls()).toHaveLength(2);
    const sent = loadCalls().map(([, fd]) => Object.fromEntries([...fd.entries()]));
    expect(sent).toEqual(expect.arrayContaining([
      { sessionId: expect.any(String), xtreamServer: expect.stringContaining('alpha.example'), xtreamUsername: 'ann', xtreamPassword: 'p1' },
      { sessionId: expect.any(String), xtreamServer: expect.stringContaining('beta.example'), xtreamUsername: 'ben', xtreamPassword: 'p2' },
    ]));
    expect(FakeEventSource.instances.map((es) => es.url).sort()).toEqual(['/api/stream-updates/sess-1', '/api/stream-updates/sess-2']);

    // Progress panel: header, counts, a row per account, grouped by host.
    expect(screen.getByText('Run in progress')).toBeTruthy();
    expect(screen.getByText('ann')).toBeTruthy();
    expect(screen.getByText('ben')).toBeTruthy();
    expect(screen.getByText('alpha.example:8080')).toBeTruthy();
    expect(screen.getByText('beta.example:8080')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Preview' })).toBeNull();
    expect(onBulkProgressChange).toHaveBeenLastCalledWith(expect.objectContaining({ isActive: true, total: 2 }));

    // One finishes, one fails: the panel says so and the run completes.
    const byUser = (u) => FakeEventSource.instances[sent.findIndex((s) => s.xtreamUsername === u)];
    await act(async () => { byUser('ann').dispatch('complete', { type: 'complete', totalChannels: 321 }); });
    await act(async () => {
      byUser('ben').dispatch('error', { type: 'error', stage: 'channel_error', message: 'Login rejected by provider' });
    });
    expect(onAllDone).toHaveBeenCalledWith({ done: 1, failed: 1, total: 2 });
    expect(screen.getByText('Run complete')).toBeTruthy();
    expect(screen.getAllByText(/Login rejected by provider/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Retry 1 failed/ })).toBeTruthy();
    expect(onBulkProgressChange).toHaveBeenLastCalledWith(expect.objectContaining({ isActive: false, done: 1, failed: 1 }));
  });

  it('Retry failed re-queues only the failed account', async () => {
    render(<BulkAddSources />);
    paste(TWO);
    await parse();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add 2 Sources' })); });
    await vi.waitFor(() => expect(FakeEventSource.instances.length).toBe(2));
    const [first, second] = FakeEventSource.instances;
    await act(async () => { first.dispatch('complete', { type: 'complete', totalChannels: 1 }); });
    await act(async () => { second.dispatch('error', { type: 'error', message: 'boom' }); });

    const before = loadCalls().length;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Retry 1 failed/ })); });
    await vi.waitFor(() => expect(FakeEventSource.instances.length).toBe(3));
    expect(loadCalls().length).toBe(before + 1);
    const retried = Object.fromEntries([...loadCalls().at(-1)[1].entries()]);
    const failedUser = Object.fromEntries([...loadCalls()[1][1].entries()]).xtreamUsername;
    expect(retried.xtreamUsername).toBe(failedUser);
    expect(screen.getByText('Run in progress')).toBeTruthy();
  });

  it('a failed session create fails that row without stopping the other', async () => {
    let n = 0;
    api.post.mockImplementation(async (url) => {
      if (url === '/session/create') {
        n += 1;
        if (n === 1) throw Object.assign(new Error('nope'), { response: { data: { error: 'Session store down' } } });
        return { data: { sessionId: 'sess-ok' } };
      }
      return { data: { success: true } };
    });
    render(<BulkAddSources />);
    paste(TWO);
    await parse();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add 2 Sources' })); });
    await vi.waitFor(() => expect(FakeEventSource.instances.length).toBe(1));
    expect(screen.getAllByText(/Session store down/).length).toBeGreaterThan(0);
    expect(screen.getByText('Run in progress')).toBeTruthy();
  });
});
