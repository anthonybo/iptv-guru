import { useEffect, useState } from 'react';

// Bundled-EPG state (post-035). Local refreshing flag so the
// button can show a spinner while ingest runs (5-90s depending on
// provider EPG size). Optimistic status update so the user sees
// "pending" the moment they click; the real status comes back in
// the response and overwrites.
export function useBundledEpg(source) {
  const [isRefreshingBundledEpg, setIsRefreshingBundledEpg] = useState(false);
  const [optimisticBundledEpg, setOptimisticBundledEpg] = useState(null);
  const bundledEpgView = optimisticBundledEpg || {
    status: source.bundled_epg_status,
    error: source.bundled_epg_error,
    channelCount: source.bundled_epg_channel_count || 0,
    programCount: source.bundled_epg_program_count || 0,
    lastRefreshed: source.bundled_epg_last_refreshed,
    url: source.bundled_epg_url
  };
  // Clear optimistic state when the underlying source row updates so
  // the polled status (truth) takes over again.
  useEffect(() => { setOptimisticBundledEpg(null); }, [
    source.bundled_epg_status,
    source.bundled_epg_last_refreshed
  ]);

  const handleRefreshBundledEpg = async () => {
    if (isRefreshingBundledEpg) return;
    setIsRefreshingBundledEpg(true);
    setOptimisticBundledEpg({
      ...bundledEpgView,
      status: 'pending',
      error: null
    });
    try {
      const res = await fetch(`/api/iptv/sources/${source.id}/refresh-bundled-epg`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('authToken') || ''}` },
        body: JSON.stringify({})
      });
      const body = await res.json().catch(() => ({}));
      if (body && body.status) {
        setOptimisticBundledEpg({
          status: body.status.bundled_epg_status,
          error: body.status.bundled_epg_error,
          channelCount: body.status.bundled_epg_channel_count || 0,
          programCount: body.status.bundled_epg_program_count || 0,
          lastRefreshed: body.status.bundled_epg_last_refreshed,
          url: body.status.bundled_epg_url
        });
      }
    } catch (e) {
      setOptimisticBundledEpg({
        ...bundledEpgView,
        status: 'failed',
        error: String(e.message || e)
      });
    } finally {
      setIsRefreshingBundledEpg(false);
    }
  };

  return { bundledEpgView, isRefreshingBundledEpg, handleRefreshBundledEpg };
}

export default useBundledEpg;
