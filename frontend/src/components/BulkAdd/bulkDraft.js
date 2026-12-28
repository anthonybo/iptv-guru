/**
 * Bulk add survives a page reload (2026-12-10). A reload in the middle of adding lost a
 * checked list of ~300 accounts and the 2 picks still waiting to be added: the list, the
 * check results and the ticks lived only in the page. They are kept in sessionStorage,
 * so they come back in the same tab and go away when the tab closes.
 */
const KEY = 'bulkAddDraft';

/**
 * One line for the server log (via utils/logger.js) naming an account without its
 * password: enough to find it again in a pasted list if the draft is gone too.
 */
export const describeForLog = (e, r) => {
  let host = e.server;
  try { host = new URL(e.server).host; } catch (_) { /* keep as is */ }
  const who = e.type === 'stalker' ? e.mac : e.username;
  if (!r) return `${e.type} ${host} ${who}`;
  const exp = r.expDate ? new Date(r.expDate * 1000).toISOString().slice(0, 10) : 'no expiry';
  const conns = r.maxConnections != null ? `${r.activeConnections ?? '?'}/${r.maxConnections} conn` : 'conn ?';
  return `${e.type} ${host} ${who}: ${r.status || (r.ok ? 'ok' : 'failed')}, ${exp}, ${conns}`;
};
const VERSION = 1;

export function loadDraft(storage = window.sessionStorage) {
  try {
    const d = JSON.parse(storage.getItem(KEY));
    return d && d.v === VERSION ? d : null;
  } catch (_) {
    return null;
  }
}

export function saveDraft(draft, storage = window.sessionStorage) {
  try {
    if (!draft.rawText?.trim() && !draft.parsed) storage.removeItem(KEY);
    else storage.setItem(KEY, JSON.stringify({ v: VERSION, ...draft }));
  } catch (_) {
    // Full storage: the draft is a convenience, never a reason to fail.
  }
}

export function clearDraft(storage = window.sessionStorage) {
  try { storage.removeItem(KEY); } catch (_) { /* ignore */ }
}

/**
 * Check results as they stand after a reload: answers that landed stay; anything that
 * was still waiting or in flight is "stopped" (its request died with the page).
 */
export function settleResults(results = {}) {
  return Object.fromEntries(Object.entries(results).map(([k, r]) => {
    if (!r || r.state !== 'done') return [k, { state: 'stopped' }];
    const next = { ...r, channelsPending: false, streamPending: false };
    delete next.streamProgress;
    delete next.held;
    return [k, next];
  }));
}
