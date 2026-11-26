// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// 2026-11-26: with no sort chosen the service sent sort=recent, so a search never got the
// server's best-match order (exact title first) although the menu said "Best match".
const api = vi.hoisted(() => ({ get: vi.fn(async () => ({ data: {} })) }));
vi.mock('../utils/apiClient', () => ({ default: api }));
// eslint-disable-next-line import/first
import vodService from './vodService';

describe('vodService browse sort', () => {
  it('leaves the sort to the server unless one is chosen', async () => {
    await vodService.getMovies({ search: 'batman' });
    await vodService.getSeriesList({ search: 'cops' });
    expect(api.get.mock.calls.map((c) => c[1].params.sort)).toEqual([undefined, undefined]);
    await vodService.getMovies({ search: 'batman', sort: 'title' });
    expect(api.get.mock.calls[2][1].params.sort).toBe('title');
  });
});
