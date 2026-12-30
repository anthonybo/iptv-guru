import React, { useState } from 'react';
import iptvSourcesService from '../../../services/iptvSourcesService';
import { keep, last } from '../../../utils/lastSeen';

// The page's source list: load, rename, delete. The load-on-revision effect
// stays in MyIPTVs so effects keep their original order.
export function useSources({ setNotification, removeTestResults, bumpSourceListRevision }) {
  const [sources, setSources] = useState(() => last('mySources') || []);
  const [loading, setLoading] = useState(sources.length === 0);
  const [error, setError] = useState(null);

  const loadSources = async () => {
    try {
      // Only flash the "Loading sources…" spinner when we have NOTHING
      // to show yet. On a re-fetch (after a source was added in the
      // global modal, after a refresh-all, etc.) we already have the
      // current list rendered and can update in place — toggling
      // loading=true would otherwise collapse every domain card to a
      // big centered spinner mid-flow, hiding the user's expanded
      // panels, scroll position, and any per-row status badges that
      // just landed.
      const isInitialLoad = sources.length === 0;
      if (isInitialLoad) setLoading(true);
      setError(null);
      const data = await iptvSourcesService.getUserSources();
      setSources(keep('mySources', data));
    } catch (err) {
      console.error('Error loading sources:', err);
      setError('Failed to load IPTV sources');
    } finally {
      setLoading(false);
    }
  };

  const handleEditNickname = async (sourceId, nickname) => {
    try {
      await iptvSourcesService.updateSourceNickname(sourceId, nickname);
      // Update local state
      setSources(prev => prev.map(s => s.id === sourceId ? { ...s, nickname } : s));
      bumpSourceListRevision();
      setNotification({
        type: 'success',
        message: 'Nickname updated successfully'
      });
      setTimeout(() => setNotification(null), 3000);
    } catch (err) {
      console.error('Error updating nickname:', err);
      setNotification({
        type: 'error',
        message: 'Failed to update nickname'
      });
      setTimeout(() => setNotification(null), 5000);
    }
  };

  // Second line of defence against duplicate deletes — the row's own
  // isDeleting flag is the primary lock, but if React batches an
  // event burst weirdly, this ref-backed Set keeps a per-source
  // in-flight marker so the same DELETE can't go out 6 times in the
  // same second (which is what the backend logs caught when the
  // button had no in-flight feedback).
  const deletingRef = React.useRef(new Set());

  const handleDelete = async (sourceId) => {
    if (deletingRef.current.has(sourceId)) return;
    deletingRef.current.add(sourceId);
    try {
      await iptvSourcesService.deleteSource(sourceId);
      // Remove from local state
      setSources(prev => prev.filter(s => s.id !== sourceId));
      // Drop any persisted test result for this source so it doesn't linger.
      removeTestResults([sourceId]);
      bumpSourceListRevision();
      setNotification({
        type: 'success',
        message: 'Source deleted successfully'
      });
      setTimeout(() => setNotification(null), 3000);
    } catch (err) {
      console.error('Error deleting source:', err);
      const errorMsg = err.response?.data?.error || 'Failed to delete source';
      setNotification({
        type: 'error',
        message: errorMsg
      });
      setTimeout(() => setNotification(null), 5000);
    } finally {
      deletingRef.current.delete(sourceId);
    }
  };

  return { sources, setSources, loading, error, loadSources, handleEditNickname, handleDelete };
}

export default useSources;
