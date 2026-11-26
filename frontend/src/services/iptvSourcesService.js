import apiClient from '../utils/apiClient';
import axios from 'axios';

/**
 * Service for managing user's IPTV sources
 */
class IPTVSourcesService {
  /**
   * Get all IPTV sources for the authenticated user
   * @returns {Promise<Array>} List of sources with preferences
   */
  async getUserSources() {
    try {
      const response = await apiClient.get('/iptv/sources');
      return response.data.sources || [];
    } catch (error) {
      console.error('Error fetching user sources:', error);
      throw error;
    }
  }

  /**
   * Toggle source active state
   * @param {number} sourceId - Source ID
   * @param {boolean} isActive - New active state
   * @returns {Promise<Object>} Response data
   */
  async toggleSourceActive(sourceId, isActive) {
    try {
      const response = await apiClient.post(`/iptv/sources/${sourceId}/activate`, {
        isActive
      });
      return response.data;
    } catch (error) {
      console.error('Error toggling source active state:', error);
      throw error;
    }
  }

  /**
   * Update source priority
   * @param {number} sourceId - Source ID
   * @param {number} priority - New priority (1, 2, 3...)
   * @returns {Promise<Object>} Response data
   */
  async updateSourcePriority(sourceId, priority) {
    try {
      const response = await apiClient.put(`/iptv/sources/${sourceId}/priority`, {
        priority
      });
      return response.data;
    } catch (error) {
      console.error('Error updating source priority:', error);
      throw error;
    }
  }

  /**
   * Update source nickname
   * @param {number} sourceId - Source ID
   * @param {string} nickname - New nickname
   * @returns {Promise<Object>} Response data
   */
  async updateSourceNickname(sourceId, nickname) {
    try {
      const response = await apiClient.put(`/iptv/sources/${sourceId}/nickname`, {
        nickname
      });
      return response.data;
    } catch (error) {
      console.error('Error updating source nickname:', error);
      throw error;
    }
  }

  /**
   * Update source credentials (URL, username, password)
   * @param {number} sourceId - Source ID
   * @param {Object} credentials - { url, username, password }
   * @returns {Promise<Object>} Response data
   */
  async updateSourceCredentials(sourceId, credentials) {
    try {
      const response = await apiClient.put(`/iptv/sources/${sourceId}/credentials`, credentials);
      return response.data;
    } catch (error) {
      console.error('Error updating source credentials:', error);
      throw error;
    }
  }

  /**
   * Batch reorder sources (for drag-and-drop)
   * @param {Array<{sourceId: number, priority: number}>} sources - Sources with new priorities
   * @returns {Promise<Object>} Response data
   */
  async reorderSources(sources) {
    try {
      const response = await apiClient.put('/iptv/sources/reorder', {
        sources
      });
      return response.data;
    } catch (error) {
      console.error('Error reordering sources:', error);
      throw error;
    }
  }

  /**
   * Delete source from user's account
   * @param {number} sourceId - Source ID
   * @returns {Promise<Object>} Response data
   */
  async deleteSource(sourceId) {
    try {
      const response = await apiClient.delete(`/iptv/sources/${sourceId}`);
      return response.data;
    } catch (error) {
      console.error('Error deleting source:', error);
      throw error;
    }
  }

  /**
   * Get alternate feeds for a channel
   * @param {string} channelName - Channel name
   * @param {string} epgChannelId - EPG channel ID (optional)
   * @returns {Promise<Array>} List of alternate feeds
   */
  async getAlternateFeeds(channelName, epgChannelId = null) {
    try {
      const params = { channelName };
      if (epgChannelId) {
        params.epgChannelId = epgChannelId;
      }

      const response = await apiClient.get('/iptv/alternate-feeds', { params });
      return response.data.feeds || [];
    } catch (error) {
      // If not authenticated, return empty array
      if (error.response?.status === 401) {
        return [];
      }
      console.error('Error fetching alternate feeds:', error);
      throw error;
    }
  }

  /**
   * Refresh account information for an Xtream source
   * @param {number} sourceId - Source ID
   * @returns {Promise<Object>} Updated account info
   */
  /**
   * Refreshes run on the server as a job (backend/services/sourceRefreshJobs.js):
   * starting one returns at once, and the run keeps going if the page closes.
   * @param {{ mode: 'all'|'channels'|'movies'|'series', sourceIds?: number[], scope?: string }} opts
   * @returns {Promise<{ run: object, alreadyRunning: boolean }>}
   */
  async startRefreshJob({ mode, sourceIds, scope }) {
    const response = await apiClient.post('/source-refresh', { mode, sourceIds, scope });
    return response.data;
  }

  /** @returns {Promise<{ running: object|null, runs: object[] }>} */
  async getRefreshJobStatus() {
    const response = await apiClient.get('/source-refresh/status');
    return response.data;
  }

  /** Per-account outcomes of one run: { [sourceId]: { status, error?, ms } } */
  async getRefreshJobResults(runId) {
    const response = await apiClient.get(`/source-refresh/${runId}/results`);
    return response.data.results || {};
  }

  async cancelRefreshJob(runId) {
    const response = await apiClient.post(`/source-refresh/${runId}/cancel`);
    return response.data;
  }

  /**
   * Refresh VOD catalog only (no channels) for one source.
   * @param {number} sourceId
   * @param {{ kind?: 'movies'|'series'|'all', signal?: AbortSignal }} opts
   */
  async refreshVod(sourceId, { kind = 'all', signal } = {}) {
    try {
      const response = await apiClient.post(
        `/iptv/sources/${sourceId}/refresh-vod?kind=${encodeURIComponent(kind)}`,
        {},
        { timeout: 20 * 60 * 1000, signal }
      );
      return response.data;
    } catch (error) {
      if (axios.isCancel?.(error) || error.name === 'CanceledError' || error.name === 'AbortError') {
        const cancelErr = new Error('Cancelled');
        cancelErr.cancelled = true;
        throw cancelErr;
      }
      throw error;
    }
  }

  async refreshAccountInfo(sourceId, { signal, skipVod = false } = {}) {
    try {
      // Generous timeout — large Xtream providers with 50k+ channels
      // and a pg_trgm GIN index take 10-15 min on the INSERT step.
      // 20 min matches the backend's req.setTimeout, so we won't
      // give up before the server does.
      //
      // skipVod=true is what bulk "Refresh all" uses to skip the
      // 5-min-per-source VOD ingest — channel listings come back
      // fast and the user can trigger VOD separately if they care.
      const url = `/iptv/sources/${sourceId}/refresh-account-info${skipVod ? '?skipVod=1' : ''}`;
      const response = await apiClient.post(url, {}, {
        timeout: 20 * 60 * 1000,
        // AbortController signal — when the user hits Cancel on the
        // Refresh-all pill we cancel the in-flight axios call. The
        // backend route's req 'close' handler picks up the
        // disconnect and stops the host-bucket loop.
        signal,
      });
      return response.data;
    } catch (error) {
      // Don't noisy-log canceled requests — that's the user's intent.
      if (axios.isCancel?.(error) || error.name === 'CanceledError' || error.name === 'AbortError') {
        const cancelErr = new Error('Cancelled');
        cancelErr.cancelled = true;
        throw cancelErr;
      }
      console.error('Error refreshing account info:', error);
      throw error;
    }
  }

  /**
   * Test stream connectivity for a source
   * @param {number} sourceId - Source ID
   * @returns {Promise<Object>} Stream diagnostics
   */
  // `signal` lets a bulk run abort the request that is already in flight.
  // Without it Stop could only take effect between sources, and one source can
  // occupy a worker for ~35s (5 streams x 5s ffprobe timeout + overhead) — so
  // the button looked dead for half a minute.
  async testStreams(sourceId, { signal } = {}) {
    try {
      const response = await apiClient.post(
        `/iptv/sources/${sourceId}/test-streams`,
        undefined,
        { signal }
      );
      return response.data;
    } catch (error) {
      if (error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError') {
        const cancelled = new Error('cancelled');
        cancelled.cancelled = true;
        throw cancelled;
      }
      console.error('Error testing streams:', error);
      throw error;
    }
  }

  /**
   * Read-only look at a pasted account before adding it. Nothing is saved.
   * part 'info': status, expiry, connections (fast); `channelsPending` means an
   * Xtream channel count can be fetched with part 'channels' (slow: whole list).
   * @param {{type:string, server:string, username?:string, password?:string, mac?:string}} entry
   * @param {AbortSignal} [signal]
   * @returns {Promise<{ok:boolean, status:string, expDate:number|null, isTrial?:boolean,
   *   activeConnections?:number|null, maxConnections?:number|null, channels?:number|null, error?:string}>}
   */
  /**
   * Add IPTV Source's Decode: peel base64 / URL / hex layers and decrypt any
   * paste.sh link in `text`. Returns { steps: [{kind, text}], text, pastes: [{url, ok, text|error}] }.
   */
  async decodeText(text) {
    const response = await apiClient.post('/tools/decode', { text });
    return response.data;
  }

  async checkAccount(entry, signal, part = 'info', { onProgress } = {}) {
    const { type, server, username, password, mac, streamPick } = entry;
    const body = { type, server, username, password, mac, part, streamPick };
    if (part === 'stream' && onProgress) return checkWithProgress(body, signal, onProgress);
    const response = await apiClient.post('/iptv/check-account', body, { signal });
    return response.data;
  }
}

/**
 * The stream test takes 10-40 s per account, so the backend can answer as
 * newline-delimited JSON: a {progress} line as each channel finishes, then
 * {result} (routes/accountCheck.js). fetch, not axios, to read it as it comes.
 */
async function checkWithProgress(body, signal, onProgress) {
  const token = localStorage.getItem('auth_token');
  const res = await fetch('/api/iptv/check-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ ...body, progress: true }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`check failed: HTTP ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let result = null;
  const take = (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.progress) onProgress(msg.progress);
    if (msg.result) result = msg.result;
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
  if (!result) throw new Error('check ended without a result');
  return result;
}

export default new IPTVSourcesService();
