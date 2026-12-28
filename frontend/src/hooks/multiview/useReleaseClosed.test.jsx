// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useReleaseClosed from './useReleaseClosed';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

it('releases a tile that was closed or replaced, not one that was refreshed', () => {
  localStorage.setItem('auth_token', 'test');
  const fetch = vi.fn(() => Promise.resolve());
  vi.stubGlobal('fetch', fetch);
  const a = { id: 'xtream_1', sourceId: 5 };
  const b = { id: 'xtream_1', sourceId: 6 }; // the same number on another account
  const { rerender } = renderHook(({ streams }) => useReleaseClosed(streams, 'sess'), { initialProps: { streams: [] } });
  rerender({ streams: [a, b] });
  rerender({ streams: [{ ...a, _refreshKey: 1 }, b] });
  expect(fetch).not.toHaveBeenCalled();
  rerender({ streams: [{ ...a, _refreshKey: 1 }] });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/stream/hls/sess/xtream_1/release?source_id=6']);
});
