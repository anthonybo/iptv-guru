// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useChannelPicker } from './useChannelPicker';

// A search that is still running must not be overwritten by an older,
// faster one. Seen live: "rellz" answered "0" in 4s while "reelz" was still
// running (12s), and the picker showed "No rows" under the "reelz" title.
describe('useChannelPicker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('ignores an older search that answers after a newer one started', async () => {
    localStorage.setItem('auth_token', 't');
    const pending = {};
    vi.stubGlobal('fetch', vi.fn((url, init) => {
      const { query } = JSON.parse(init.body);
      return new Promise((resolve) => { pending[query] = resolve; });
    }));
    const answer = (query, candidates) => pending[query]({
      ok: true,
      status: 200,
      json: async () => ({ success: true, candidates })
    });

    const { result } = renderHook(() => useChannelPicker({ streams: [] }));

    let typo; let real;
    act(() => { typo = result.current.openForQuery('rellz'); });
    act(() => { real = result.current.openForQuery('reelz'); });

    await act(async () => { answer('rellz', []); await typo; });
    expect(result.current.pickerState.loading).toBe(true);
    expect(result.current.pickerState.candidates).toEqual([]);

    const reelz = [{ id: 'xtream_1', name: 'US: REELZ' }];
    await act(async () => { answer('reelz', reelz); await real; });
    expect(result.current.pickerState.loading).toBe(false);
    expect(result.current.pickerState.candidates).toEqual(reelz);
    expect(result.current.pickerState.currentQuery).toBe('reelz');
  });

  it('drops a result that arrives after the picker was closed', async () => {
    localStorage.setItem('auth_token', 't');
    let resolve;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((r) => { resolve = r; })));

    const { result } = renderHook(() => useChannelPicker({ streams: [] }));
    let p;
    act(() => { p = result.current.openForQuery('reelz'); });
    act(() => { result.current.closePicker(); });
    // Let close()'s deferred reset run first: the slow answer lands later.
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    await act(async () => {
      resolve({ ok: true, status: 200, json: async () => ({ success: true, candidates: [{ id: 'x', name: 'Reelz' }] }) });
      await p;
    });
    expect(result.current.pickerState.candidates).toEqual([]);
  });
});
