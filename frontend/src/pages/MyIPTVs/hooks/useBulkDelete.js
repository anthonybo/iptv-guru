import { useEffect, useState } from 'react';

// Bucket-wide delete: the confirm modal's state, a live elapsed counter and
// the serial delete loop.
export function useBulkDelete({ handleDelete, setNotification }) {
  const [bulkDelete, setBulkDelete] = useState(null); // { sources, groups } | null
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteProgress, setBulkDeleteProgress] = useState({ done: 0, total: 0 });
  const [bulkDeleteStartedAt, setBulkDeleteStartedAt] = useState(null);
  const [bulkDeleteElapsedMs, setBulkDeleteElapsedMs] = useState(0);

  useEffect(() => {
    if (!bulkDeleteStartedAt) return undefined;
    const id = setInterval(() => setBulkDeleteElapsedMs(Date.now() - bulkDeleteStartedAt), 250);
    return () => clearInterval(id);
  }, [bulkDeleteStartedAt]);

  const handleBulkDeleteConfirmed = async () => {
    if (!bulkDelete || bulkDeleting) return;
    const targets = bulkDelete.sources;
    setBulkDeleting(true);
    setBulkDeleteProgress({ done: 0, total: targets.length });
    setBulkDeleteStartedAt(Date.now());
    setBulkDeleteElapsedMs(0);
    // Serial: the DELETE cascades into the media library and firing 40 of them
    // at once is how the row-lock contention on movie_streams turns a minute
    // into a stall.
    for (const src of targets) {
      try { await handleDelete(src.id); } catch (e) { /* handleDelete notifies */ }
      setBulkDeleteProgress((p) => ({ ...p, done: p.done + 1 }));
    }
    setBulkDeleting(false);
    setBulkDeleteStartedAt(null);
    setBulkDeleteElapsedMs(0);
    setBulkDelete(null);
    setNotification({ type: 'success', message: `Deleted ${targets.length} sources` });
    setTimeout(() => setNotification(null), 4000);
  };

  return {
    bulkDelete,
    setBulkDelete,
    bulkDeleting,
    bulkDeleteProgress,
    bulkDeleteElapsedMs,
    handleBulkDeleteConfirmed,
  };
}

export default useBulkDelete;
