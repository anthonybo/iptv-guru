/**
 * What a poster already knows about a title (title, year, art), kept when it
 * is opened so the title page can draw its top straight away while the rest
 * loads (2026-11-26). Lost on reload, which is fine: the page then waits.
 */
const peeks = new Map();
const MAX = 200;

export function rememberPeek(item) {
  if (!item?.id || !item.title) return;
  peeks.delete(item.id);
  peeks.set(item.id, { title: item.title, year: item.year, poster_url: item.poster_url, backdrop_url: item.backdrop_url });
  if (peeks.size > MAX) peeks.delete(peeks.keys().next().value);
}

export const peekAt = (id) => peeks.get(id) || null;
