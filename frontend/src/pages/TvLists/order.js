/** The order of a list's channels. Each category stays together, and numbers follow the order. */

/** Channels by category, in the order the categories first appear. */
export function groups(channels) {
  const map = new Map();
  for (const c of channels) {
    if (!map.has(c.category)) map.set(c.category, []);
    map.get(c.category).push(c);
  }
  return [...map].map(([name, items]) => ({ name, items }));
}

const numbered = (channels) => groups(channels).flatMap((g) => g.items).map((c, i) => (c.number === i + 1 ? c : { ...c, number: i + 1 }));

/** Puts channel `id` before or after channel `target`, in that one's category; or last in category `category`. */
export function moveTo(channels, id, { target, after = false, category }) {
  const moving = channels.find((c) => c.id === id);
  const rest = channels.filter((c) => c.id !== id);
  const at = rest.findIndex((c) => c.id === target);
  if (!moving || (at < 0 && !category)) return channels;
  if (at < 0) return numbered([...rest, { ...moving, category }]);
  rest.splice(after ? at + 1 : at, 0, { ...moving, category: rest[at].category });
  return numbered(rest);
}

/** One step up or down. Past the edge of its category, it joins the next one. */
export function step(channels, id, by) {
  const i = channels.findIndex((c) => c.id === id);
  const next = channels[i + by];
  if (i < 0 || !next) return channels;
  const same = next.category === channels[i].category;
  return moveTo(channels, id, { target: next.id, after: same ? by > 0 : by < 0 });
}

/** Moves a whole category up (-1) or down (1). */
export function stepCategory(channels, name, by) {
  const all = groups(channels);
  const i = all.findIndex((g) => g.name === name);
  if (i < 0 || !all[i + by]) return channels;
  [all[i], all[i + by]] = [all[i + by], all[i]];
  return numbered(all.flatMap((g) => g.items));
}

/** Gives a channel this number, as far as its category reaches. */
export function setNumber(channels, id, number) {
  const own = channels.filter((c) => c.category === channels.find((x) => x.id === id)?.category);
  if (!own.length) return channels;
  const target = own[Math.min(own.length, Math.max(1, number - own[0].number + 1)) - 1];
  if (target.id === id) return channels;
  return moveTo(channels, id, { target: target.id, after: target.number > channels.find((x) => x.id === id).number });
}
