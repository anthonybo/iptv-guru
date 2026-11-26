// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EpgSyncStatus from './EpgSyncStatus';
import SourceRefreshStatus from './SourceRefreshStatus';

// Both status widgets poll while a run goes. Each JSON response is a new
// object, so an effect keyed on `status.running` (an object) re-ran after every
// response and fetched again at once: measured 4,932 GET /api/epg-sync/status
// per minute during a sync. Polling must follow the interval only.
const runningBody = (url) => (url.includes('epg-sync')
  ? { running: { id: 1, step: 'Loading', progress: 0.5 }, runs: [] }
  : { running: { id: 1, mode: 'all', done: 3, total: 10, startedAt: new Date().toISOString() }, runs: [] });

describe.each([
  ['EpgSyncStatus', EpgSyncStatus, 4000],
  ['SourceRefreshStatus', SourceRefreshStatus, 3000],
])('%s polling', (_name, Component, runningMs) => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.setItem('auth_token', 't');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('fetches at the running interval, not once per response', async () => {
    const fetchMock = vi.fn(async (url) => ({ ok: true, status: 200, json: async () => runningBody(url) }));
    vi.stubGlobal('fetch', fetchMock);

    render(<Component />);
    const seconds = 30;
    for (let i = 0; i < seconds * 10; i += 1) {
      // Advance in 100 ms steps and let each fetch promise settle and re-render.
      // eslint-disable-next-line no-await-in-loop
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    }

    // One initial fetch, one more when it learns a run is going (the interval
    // switches from idle to running), then one per running interval.
    const bound = 2 + Math.ceil((seconds * 1000) / runningMs);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(3);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(bound);
  });
});
