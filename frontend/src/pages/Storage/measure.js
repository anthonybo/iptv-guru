/** Sizes in words, and the sums the views share. */
export const size = (b) => (b >= 1e11 ? `${Math.round(b / 1e9)} GB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : b > 0 ? `${Math.max(1, Math.round(b / 1e3))} KB` : '0');
export const count = (n, one, many = `${one}s`) => `${Math.round(n).toLocaleString()} ${Math.round(n) === 1 ? one : many}`;
export const holds = (k) => [k.accounts ? count(k.accounts, 'account') : '', k.channels ? `about ${count(k.channels, 'channel')}` : ''].filter(Boolean).join(', ');
export const share = (b, of) => { const p = of ? (b / of) * 100 : 0; return p < 0.1 ? 'under 0.1%' : `${p.toFixed(p < 10 ? 1 : 0)}%`; };

/** The biggest `max`, the rest as one. */
export function fold(kids, max) {
  if (kids.length <= max) return kids;
  const rest = kids.slice(max - 1);
  const sum = (key) => rest.reduce((n, k) => n + (k[key] || 0), 0);
  return [...kids.slice(0, max - 1), { name: `${rest.length} smaller ones`, bytes: sum('bytes'), accounts: sum('accounts'), channels: sum('channels'), freeable: sum('freeable'), rest: true }];
}

/** The laptop's disk: this app, other projects' databases, everything else, free. */
export function diskParts({ disk, bytes, database }) {
  const others = database.others?.bytes || 0;
  return { app: bytes, others, rest: Math.max(0, disk.bytes - disk.free - bytes - others), free: disk.free };
}

/** Blocks as big as their numbers, as square as they go: [{ item, x, y, w, h }]. */
export function blocks(items, x, y, w, h) {
  const total = items.reduce((n, i) => n + i.bytes, 0);
  let left = items.map((item) => ({ item, area: (item.bytes / total) * w * h })).filter((i) => i.area > 0).sort((a, b) => b.area - a.area);
  const worst = (row, side) => { const t = row.reduce((n, i) => n + i.area, 0); return Math.max(...row.map((i) => Math.max((side * side * i.area) / (t * t), (t * t) / (side * side * i.area)))); };
  const out = [];
  while (left.length) {
    const side = Math.min(w, h);
    const row = [left[0]];
    while (row.length < left.length && worst([...row, left[row.length]], side) <= worst(row, side)) row.push(left[row.length]);
    const deep = row.reduce((n, i) => n + i.area, 0) / side;
    let at = 0;
    for (const i of row) {
      const long = i.area / deep;
      out.push(w >= h ? { item: i.item, x, y: y + at, w: deep, h: long } : { item: i.item, x: x + at, y, w: long, h: deep });
      at += long;
    }
    if (w >= h) { x += deep; w -= deep; } else { y += deep; h -= deep; }
    left = left.slice(row.length);
  }
  return out;
}

/** Heights that fill `room`, true to the numbers except that none is under its smallest. */
export function heights(items, room, least = 6) {
  const total = items.reduce((n, i) => n + i.bytes, 0) || 1;
  const min = (i) => i.least || least;
  const small = new Set();
  for (;;) {
    const free = room - [...small].reduce((n, i) => n + min(i), 0);
    const rest = items.filter((i) => !small.has(i)).reduce((n, i) => n + i.bytes, 0) || total;
    const more = items.filter((i) => !small.has(i) && (i.bytes / rest) * free < min(i));
    if (!more.length || small.size === items.length) return items.map((i) => (small.has(i) ? min(i) : (i.bytes / rest) * free));
    more.forEach((i) => small.add(i));
  }
}
