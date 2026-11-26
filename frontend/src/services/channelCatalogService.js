import apiClient from '../utils/apiClient';

/**
 * The Channels page's faceted table (backend routes/channelCatalog.js).
 * `filters`: { search, categories[], sources[], guide, health[], sort, dir }.
 */
function params(filters = {}, extra = {}) {
  const p = new URLSearchParams();
  if (filters.search) p.set('search', filters.search);
  (filters.categories || []).forEach((c) => p.append('category', c));
  (filters.sources || []).forEach((s) => p.append('source', String(s)));
  if (filters.guide) p.set('guide', filters.guide);
  (filters.health || []).forEach((h) => p.append('health', h));
  if (filters.sort) { p.set('sort', filters.sort); p.set('dir', filters.dir || 'asc'); }
  Object.entries(extra).forEach(([k, v]) => { if (v != null && v !== '') p.set(k, String(v)); });
  return p.toString();
}

const channelCatalogService = {
  /** One page of account copies: { rows, hasMore, page, limit }. */
  async list(filters, { page = 1, limit = 100, signal } = {}) {
    const res = await apiClient.get(`/channel-catalog?${params(filters, { page, limit })}`, { signal });
    return res.data;
  },

  /** Filter counts: { total, categories, accounts, guide, health } (a facet is null when it could not be counted in time). */
  async facets(filters, { categoryQuery = '', signal } = {}) {
    const res = await apiClient.get(`/channel-catalog/facets?${params(filters, { categoryQuery })}`, { signal });
    return res.data;
  },

  /**
   * Test account copies one after another with the IPTV page's stream test.
   * The server answers as newline-delimited JSON: a {result} per copy as it
   * finishes, then {done} (or {error}). fetch, not axios, to read it as it comes.
   */
  async test(copies, { onResult, signal } = {}) {
    const token = localStorage.getItem('auth_token');
    const res = await fetch('/api/channel-catalog/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ copies }),
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`Testing failed: HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let end = null;
    const take = (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      if (msg.result && onResult) onResult(msg.result);
      if (msg.done || msg.error) end = msg;
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (value) pending += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = pending.indexOf('\n')) >= 0) {
        take(pending.slice(0, nl));
        pending = pending.slice(nl + 1);
      }
      if (done) break;
    }
    take(pending);
    if (end?.error) throw new Error(end.error);
    return end || { done: true };
  },
};

export default channelCatalogService;
