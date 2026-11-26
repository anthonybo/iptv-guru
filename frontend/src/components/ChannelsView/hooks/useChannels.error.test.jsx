// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../utils/apiClient', () => ({ default: { get: vi.fn() } }));

// eslint-disable-next-line import/first
import { useChannels } from './useChannels';
// eslint-disable-next-line import/first
import apiClient from '../../../utils/apiClient';

const dbTimeout = () => Object.assign(new Error('Request failed with status code 503'), {
  response: { status: 503, data: { code: 'CHANNELS_DB_ERROR', message: 'The database took too long to answer. Try again.' } },
});

describe('Channels page: a failed load (2026-11-23)', () => {
  afterEach(() => vi.clearAllMocks());

  it("shows the server's reason, stops asking for more, and Retry loads again", async () => {
    apiClient.get.mockImplementation(async () => { throw dbTimeout(); });
    const { result } = renderHook(() => useChannels('session_x', null));
    await vi.waitFor(() => expect(result.current.error).toBe('The database took too long to answer. Try again.'));
    expect(result.current.hasMore).toBe(false);
    expect(result.current.loading).toBe(false);

    apiClient.get.mockImplementation(async (url) => (url.includes('/categories')
      ? { data: [{ name: 'News', count: 1 }] }
      : { data: { channels: [{ id: 'a1', sourceId: 1, name: 'Alpha' }], totalChannels: 1 } }));
    await act(async () => { result.current.retry(); });
    await vi.waitFor(() => expect(result.current.channels.map((c) => c.name)).toEqual(['Alpha']));
    expect(result.current.error).toBe(null);
    expect(result.current.categories.map((c) => c.name)).toEqual(['News']);
  });
});
