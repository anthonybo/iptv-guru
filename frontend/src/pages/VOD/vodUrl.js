/**
 * Movies & TV addresses (2026-11-25), so a refresh or a shared link lands on
 * the same view, and Back / Forward step through it:
 *
 *   /movies                          the Movies rows (/series: TV shows)
 *   /movies?s=all | ?s=list          Home (both kinds) | My List
 *   /movies/browse?kind=movie&q=batman&genre=Horror&service=Netflix&collection=cops&sort=…&yearFrom=…&yearTo=…&sourceId=…&categoryId=…&all=1&title=…
 *   /movies/title/m:123              a title (?k=series for a show)
 *   /movies/title/m:123?play=1       …while it plays: a refresh resumes it
 */
const GRID_KEYS = ['kind', 'q', 'genre', 'service', 'collection', 'sort', 'yearFrom', 'yearTo', 'sourceId', 'categoryId', 'title'];

export const baseOf = (kind) => (kind === 'series' ? '/series' : '/movies');

/** The view an address describes: { section, grid, detail }. */
export function parseVodUrl(kind, loc = window.location) {
  const base = baseOf(kind);
  const rest = loc.pathname.startsWith(base) ? loc.pathname.slice(base.length) : '';
  const q = new URLSearchParams(loc.search);
  const s = q.get('s');
  const section = s === 'all' || s === 'list' ? s : kind;
  const title = rest.match(/^\/title\/([^/]+)/);
  if (title) {
    const id = decodeURIComponent(title[1]);
    const k = q.get('k') === 'series' || /^(s|ss):/.test(id) ? 'series' : 'movie';
    return { section, grid: null, detail: { kind: k, id, resume: q.get('play') === '1' } };
  }
  if (rest.startsWith('/browse')) {
    const grid = {};
    for (const key of GRID_KEYS) {
      const v = q.get(key);
      if (v == null || v === '') continue;
      if (key === 'q') grid.search = v;
      else if (key === 'yearFrom' || key === 'yearTo') grid[key] = parseInt(v, 10) || null;
      else grid[key] = v;
    }
    if (q.get('all') === '1') grid.all = true;
    grid.kind = grid.kind === 'series' ? 'series' : 'movie';
    return { section, grid, detail: null };
  }
  return { section, grid: null, detail: null };
}

/** The address for a view. */
export function buildVodUrl(kind, { section, grid, detail }) {
  const base = baseOf(kind);
  if (detail) {
    const q = new URLSearchParams();
    if (detail.kind === 'series' && !/^(s|ss):/.test(String(detail.id))) q.set('k', 'series');
    if (detail.playing) q.set('play', '1');
    const qs = q.toString();
    return `${base}/title/${encodeURIComponent(detail.id)}${qs ? `?${qs}` : ''}`;
  }
  if (grid) {
    const q = new URLSearchParams();
    for (const key of GRID_KEYS) {
      const v = key === 'q' ? grid.search : grid[key];
      if (v != null && v !== '') q.set(key, String(v));
    }
    if (grid.all) q.set('all', '1');
    return `${base}/browse?${q.toString()}`;
  }
  return section && section !== kind ? `${base}?s=${section}` : base;
}
