/**
 * Bulk add to-do list (2026-12-10): a paste of 1,223 accounts is too many to check and add
 * in one go. The user works through a batch (100 by default) and parks the rest here, by
 * server, to pull from later. It lives in localStorage so it outlasts the tab, on this Mac
 * only. Accounts are stored as parsed entries; `toLine` writes each back as a line the
 * parser reads, so a batch pulled from the list goes through the same Parse / Check flow.
 */
const KEY = 'bulkAddTodo';
const VERSION = 1;

export const hostOf = (server) => {
  try { return new URL(server).host; } catch (_) { return server || 'unknown'; }
};

const keyOf = (e) => [e.type, e.server, e.username || '', e.mac || ''].join('|');

/** One line per account, in a format the bulk parser recognises on its own. */
export function toLine(e) {
  if (e.type === 'stalker') return `${e.server} ${e.mac}`;
  const base = String(e.server).replace(/\/+$/, '');
  return `${base}/get.php?username=${encodeURIComponent(e.username)}&password=${encodeURIComponent(e.password)}&type=m3u_plus`;
}

export function loadTodo(storage = window.localStorage) {
  try {
    const d = JSON.parse(storage.getItem(KEY));
    return d && d.v === VERSION && Array.isArray(d.items) ? d.items : [];
  } catch (_) {
    return [];
  }
}

function saveTodo(items, storage) {
  try {
    if (items.length) storage.setItem(KEY, JSON.stringify({ v: VERSION, items }));
    else storage.removeItem(KEY);
  } catch (_) {
    // Storage full: the caller still has the list in memory for this session.
  }
  return items;
}

const slim = (e) => (e.type === 'stalker'
  ? { type: 'stalker', server: e.server, mac: e.mac }
  : { type: e.type, server: e.server, username: e.username, password: e.password });

/** Add accounts to the list (skipping ones already on it). Returns the new list. */
export function addToTodo(entries, storage = window.localStorage) {
  const items = loadTodo(storage);
  const have = new Set(items.map(keyOf));
  entries.forEach((e) => {
    const k = keyOf(e);
    if (have.has(k)) return;
    have.add(k);
    items.push({ ...slim(e), addedAt: Date.now() });
  });
  return saveTodo(items, storage);
}

/** Take accounts off the list: `pick(item)` says which. Returns { taken, items }. */
export function takeFromTodo(pick, storage = window.localStorage) {
  const all = loadTodo(storage);
  const taken = all.filter(pick);
  const items = saveTodo(all.filter((i) => !pick(i)), storage);
  return { taken, items };
}

/** The list by server, biggest first: [{ host, count }]. */
export function todoByHost(items) {
  const counts = new Map();
  items.forEach((i) => { const h = hostOf(i.server); counts.set(h, (counts.get(h) || 0) + 1); });
  return [...counts.entries()].map(([host, count]) => ({ host, count })).sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
}
