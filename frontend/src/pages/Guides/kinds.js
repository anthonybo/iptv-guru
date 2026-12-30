/** How the guides on offer are sorted: one row a country or service, under a few headings. */
const REGIONS = {
  Americas: 'ar bb bo br bs ca cl co cr cw do ec gt hn jm mx ni pa pe py sv us uy ve',
  Europe: 'al at ba be bg by ch cy cz de dk es fi fr gb gr hr hu ie is it lt lu lv me mk mt nl no pl pt ro rs ru se si sk ua',
  'Asia Pacific': 'am au ge hk id in jp kr kz mn my nz ph sg th tw vn',
  'Middle East and Africa': 'ae eg gh il ke ng qa sa tr ug za',
};
const regionOf = Object.fromEntries(Object.entries(REGIONS).flatMap(([name, codes]) => codes.split(' ').map((c) => [c, name])));

/** [{ key, title, country, kind, adds, guides }], a row's guides with the one that brings the most first. */
export function grouped(options) {
  const rows = new Map();
  for (const o of options) {
    const kind = o.kind || 'country';
    const key = kind === 'country' ? `${o.country}|${o.title}` : o.url;
    if (!rows.has(key)) rows.set(key, { key, title: o.title, country: o.country, kind, guides: [] });
    rows.get(key).guides.push(o);
  }
  return [...rows.values()].map((r) => {
    r.guides.sort((a, b) => (b.adds || 0) - (a.adds || 0));
    return { ...r, adds: r.guides[0].adds || 0 };
  }).sort((a, b) => a.title.localeCompare(b.title));
}

const by = (name, has) => ({ name, has, list: (rows) => rows.filter(has) });
const MOST = 20;
export const KINDS = [
  { name: 'For you', has: (r) => r.adds > 0, list: (rows) => rows.filter((r) => r.adds > 0).sort((a, b) => b.adds - a.adds).slice(0, MOST) },
  by('Sports', (r) => r.kind === 'sports'),
  by('Streaming', (r) => r.kind === 'streaming'),
  by('News and entertainment', (r) => r.kind === 'entertainment'),
  ...Object.keys(REGIONS).map((name) => by(name, (r) => r.kind === 'country' && (regionOf[r.country] || 'Europe') === name)),
];
export { regionOf };
