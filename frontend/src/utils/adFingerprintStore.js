import { getToken } from './authToken';

/**
 * Fetch usage stats for the dashboard. Returns null on failure so
 * the dashboard can render a "not available" state gracefully.
 */
export async function getFingerprintStats() {
  if (!getToken()) return null;
  try {
    const res = await fetch('/api/commercial-profile/fingerprints/stats', {
      headers: { Authorization: `Bearer ${getToken()}` }
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) return null;
    return data.stats;
  } catch (e) {
    console.warn('[adFingerprintStore] stats error', e);
    return null;
  }
}
