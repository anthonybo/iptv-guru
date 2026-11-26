import { describe, expect, it } from 'vitest';
import { buildVodUrl, parseVodUrl } from './vodUrl';

const at = (url) => { const u = new URL(url, 'http://x'); return { pathname: u.pathname, search: u.search }; };

describe('Movies & TV addresses', () => {
  it('round-trips every view', () => {
    const views = [
      { section: 'movie', grid: null, detail: null },
      { section: 'all', grid: null, detail: null },
      { section: 'list', grid: null, detail: null },
      { section: 'movie', grid: { kind: 'series', search: 'the bear', genre: 'Comedy', service: 'Hulu', sort: 'rating', yearFrom: 2020, yearTo: 2024, all: true }, detail: null },
      { section: 'movie', grid: null, detail: { kind: 'series', id: 's:77', resume: true } },
    ];
    for (const v of views) {
      const url = buildVodUrl('movie', v.detail ? { ...v, detail: { ...v.detail, playing: true } } : v);
      const back = parseVodUrl('movie', at(url));
      expect(back.section).toBe(v.section);
      if (v.grid) expect(back.grid).toEqual(v.grid);
      if (v.detail) expect(back.detail).toEqual(v.detail);
    }
  });

  it('a title id with a colon survives, and a show is known by its id', () => {
    expect(buildVodUrl('movie', { section: 'movie', detail: { kind: 'movie', id: 'ms:42' } })).toBe('/movies/title/ms%3A42');
    expect(parseVodUrl('series', at('/series/title/ss%3A9')).detail).toEqual({ kind: 'series', id: 'ss:9', resume: false });
  });
});
