// @vitest-environment jsdom
import { ReadableStream } from 'node:stream/web'; // jsdom has none
import { describe, expect, it, vi } from 'vitest';

vi.mock('../utils/apiClient', () => ({ default: { post: vi.fn(async () => ({ data: { stream: 'plays' } })) } }));

// eslint-disable-next-line import/first
import apiClient from '../utils/apiClient';
// eslint-disable-next-line import/first
import iptvSourcesService from './iptvSourcesService';

describe('iptvSourcesService.checkAccount', () => {
  it('sends the stream test the channel picked in an earlier pass, and only the account fields', async () => {
    const signal = new AbortController().signal;
    const entry = { type: 'xtream', server: 'http://a.tv', username: 'u', password: 'p', raw: 'pasted line', streamPick: { id: '1250', name: 'US: CNN HD' } };
    expect(await iptvSourcesService.checkAccount(entry, signal, 'stream')).toEqual({ stream: 'plays' });
    expect(apiClient.post).toHaveBeenCalledWith(
      '/iptv/check-account',
      { type: 'xtream', server: 'http://a.tv', username: 'u', password: 'p', mac: undefined, part: 'stream', streamPick: { id: '1250', name: 'US: CNN HD' } },
      { signal },
    );
  });
});

describe('iptvSourcesService.checkAccount with progress', () => {
  it('reads the stream test as it comes: each {progress} line, split across chunks, then the result', async () => {
    const lines = [
      JSON.stringify({ progress: { stage: 'listing channels' } }),
      JSON.stringify({ progress: { done: 0, total: 5, channel: 'US: CNN HD' } }),
      JSON.stringify({ progress: { done: 1, total: 5, channel: 'Local 1' } }),
      JSON.stringify({ result: { stream: 'plays', streamPasses: 5, streamSamples: 5 } }),
    ].join('\n') + '\n';
    const bytes = new TextEncoder().encode(lines);
    // Chunks that cut lines in half, the way a network does.
    const body = new ReadableStream({
      start(c) { for (let i = 0; i < bytes.length; i += 17) c.enqueue(bytes.slice(i, i + 17)); c.close(); },
    });
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, body }));
    vi.stubGlobal('fetch', fetchMock);
    localStorage.setItem('auth_token', 'tok');
    const seen = [];
    const r = await iptvSourcesService.checkAccount({ type: 'xtream', server: 'http://a.tv', username: 'u', password: 'p' }, undefined, 'stream', { onProgress: (p) => seen.push(p) });
    expect(r).toEqual({ stream: 'plays', streamPasses: 5, streamSamples: 5 });
    expect(seen).toEqual([{ stage: 'listing channels' }, { done: 0, total: 5, channel: 'US: CNN HD' }, { done: 1, total: 5, channel: 'Local 1' }]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/iptv/check-account');
    expect(JSON.parse(init.body)).toMatchObject({ part: 'stream', progress: true, username: 'u' });
    expect(init.headers.Authorization).toBe('Bearer tok');
    vi.unstubAllGlobals();
    localStorage.clear();
  });
});
