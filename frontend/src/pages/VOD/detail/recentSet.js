/**
 * The accounts tried while playing a title (2026-11-26). Each is forgotten FORGET_MS after it
 * was tried, so a copy that played well earlier gets another turn. Before, every copy stayed
 * "tried" until you left the page: once all had hiccuped, a stand-up special kept reconnecting
 * to the one account that went silent every 13 s, while the one that had just played 20
 * minutes without a stall was never tried again.
 */
export const FORGET_MS = 2 * 60 * 1000;

export default class RecentSet {
  constructor(ms = FORGET_MS) { this.ms = ms; this.at = new Map(); }

  add(key) { this.at.set(key, Date.now()); return this; }

  has(key) {
    const t = this.at.get(key);
    return t != null && Date.now() - t < this.ms;
  }

  clear() { this.at.clear(); }
}
