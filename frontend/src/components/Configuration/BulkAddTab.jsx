import React from 'react';
import BulkAddSources from '../BulkAddSources';

/** Bulk Add tab: BulkAddSources wired to Configuration's parent callbacks. */
const BulkAddTab = ({ bulkPaste, onBulkPasteUsed, onSourceCompleted, onLoad, onLoadingChange }) => (
  <BulkAddSources
    incomingText={bulkPaste}
    onIncomingTextUsed={onBulkPasteUsed}
    onSourceCompleted={(sessionId) => {
      if (onSourceCompleted) onSourceCompleted(sessionId);
    }}
    onAllDone={({ done, failed, total }) => {
      // No status banner here: the finished run already says
      // "Run complete" with its counts, and a banner appearing
      // above the tabs pushed the whole window down as the run
      // ended (2026-11-24). The parent logs the result.
      if (onLoad) {
        onLoad({ bulk: true, done, failed, total });
      }
    }}
    onBulkProgressChange={(progress) => {
      if (!onLoadingChange) return;
      // Bridge bulk-add state into the parent's background-loadings
      // tracker via a synthetic 'bulk-add' sessionId. The parent
      // keeps the modal mounted while the entry is present, so
      // closing the modal during a bulk-add just minimizes it
      // (the floating loading bubble re-opens to the bulk-add tab).
      if (progress.isActive) {
        const status =
          `${progress.done} done · ${progress.loading} loading · ` +
          `${progress.queued} queued / ${progress.total} total`;
        onLoadingChange(true, 'bulk-add', status, 'info');
      } else {
        // Bulk-add finished (or hasn't started); remove the entry so
        // the modal can fully close when the user dismisses it.
        onLoadingChange(false, 'bulk-add', null, null);
      }
    }}
  />
);

export default BulkAddTab;
