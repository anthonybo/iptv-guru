import { useCallback } from 'react';
import { dlog } from './favStripHelpers';

/**
 * What a drop on the strip does. The strip owns the drag state and passes it in;
 * this returns its one drop handler.
 */
export default function useFavStripDrop({
  drag, setDrag, favorites, topLevel, setPendingRenameId, setFlashFolderId,
  onCreateFolder, onMoveFavorite, onReorderTopLevel
}) {
  // Drop handler — dispatches by drag source kind + drop target kind.
  //
  // Intent table (top-level drops):
  //   chip   → chip          : create folder with both
  //   chip   → folder        : add chip to folder
  //   chip   → separator     : reorder chip to that position
  //   folder → chip / folder : no-op (no nested folders v1)
  //   folder → separator     : reorder folder to that position
  //   chip   → strip-bg      : (only if dragged from folder popover) remove from folder
  return useCallback(async (target) => {
    dlog('handleDrop called', { target, drag });
    if (!drag) {
      dlog('handleDrop bail: no drag state');
      return;
    }
    const { sourceKind, sourceFavId, sourceFolderId, fromFolderId } = drag;
    setDrag(null);

    // ── Popover-drag (chip dragged out of a folder) ──────────────
    // The chip is currently inside `fromFolderId`. The drop target
    // tells us where it should go:
    //   • another folder       → move into that folder
    //   • chip / separator     → leave folder, land at top-level pos
    //   • strip-background     → leave folder, append at end
    if (fromFolderId != null) {
      if (!onMoveFavorite) {
        dlog('popover drop bail: onMoveFavorite not provided');
        return;
      }
      if (target.kind === 'folder' && target.folderId !== fromFolderId) {
        dlog('popover drop: → other folder', { folderId: target.folderId });
        await onMoveFavorite(sourceFavId, { folderId: target.folderId, position: -1 });
        return;
      }
      if (target.kind === 'folder' && target.folderId === fromFolderId) {
        dlog('popover drop: same folder, no-op');
        return;
      }
      let pos = -1;
      if (target.kind === 'separator') {
        pos = target.position;
      } else if (target.kind === 'chip') {
        // Drop before this chip = at that chip's top-level index.
        const targetIdx = topLevel.findIndex(it => it.kind === 'chip' && it.fav.id === target.favId);
        if (targetIdx >= 0) pos = targetIdx;
      }
      dlog('popover drop: → top-level', { pos, targetKind: target.kind });
      await onMoveFavorite(sourceFavId, { folderId: null, position: pos });
      return;
    }

    // Reorder into a separator slot.
    if (target.kind === 'separator') {
      if (!onReorderTopLevel) {
        dlog('handleDrop bail: onReorderTopLevel not provided');
        return;
      }
      // Locate the source in the current top-level list so we can
      // adjust the target index after filtering it out — see the
      // off-by-one comment below.
      const sourceOriginalIdx = topLevel.findIndex((it) =>
        sourceKind === 'folder'
          ? it.kind === 'folder' && it.folder.id === sourceFolderId
          : it.kind === 'chip' && it.fav.id === sourceFavId
      );
      dlog('separator drop: locating source', {
        sourceKind, sourceFavId, sourceFolderId,
        sourceOriginalIdx, targetPosition: target.position,
        topLevelSummary: topLevel.map(it => it.kind === 'folder' ? `F${it.folder.id}` : `C${it.fav.id}`)
      });
      // No-op: source is already at the target position (dropped on
      // its own neighbouring separator).
      if (sourceOriginalIdx === target.position || sourceOriginalIdx + 1 === target.position) {
        dlog('separator drop: NO-OP (source already at target position)', {
          sourceOriginalIdx, targetPosition: target.position
        });
        return;
      }

      const flat = topLevel
        .filter((it) => {
          if (sourceKind === 'folder') return !(it.kind === 'folder' && it.folder.id === sourceFolderId);
          return !(it.kind === 'chip' && it.fav.id === sourceFavId);
        })
        .map((it) => it.kind === 'folder'
          ? { kind: 'folder', id: it.folder.id }
          : { kind: 'chip', id: it.fav.id }
        );

      // Off-by-one: separator idx=N means "before original item N".
      // After filtering the source out, every original item after the
      // source shifts left by one. So if the source was BEFORE the
      // target, the target shifts left too.
      let adjustedTarget = target.position;
      if (sourceOriginalIdx >= 0 && sourceOriginalIdx < target.position) {
        adjustedTarget = target.position - 1;
      }
      const insertAt = Math.max(0, Math.min(adjustedTarget, flat.length));

      const sourceItem = sourceKind === 'folder'
        ? { kind: 'folder', id: sourceFolderId }
        : { kind: 'chip', id: sourceFavId };
      flat.splice(insertAt, 0, sourceItem);
      dlog('separator drop: calling onReorderTopLevel', { adjustedTarget, insertAt, flat });
      const result = await onReorderTopLevel(flat);
      dlog('separator drop: onReorderTopLevel result', { result });
      return;
    }

    // Chip source only past this point.
    if (sourceKind !== 'chip') return;

    // No-op drops
    if (target.kind === 'chip' && target.favId === sourceFavId) return;

    // Drop chip onto another chip → create a new folder.
    if (target.kind === 'chip') {
      if (!onCreateFolder) return;
      const sourceFav = favorites.find((f) => f.id === sourceFavId);
      const targetFav = favorites.find((f) => f.id === target.favId);
      if (!sourceFav || !targetFav) return;
      const defaultName = targetFav.name || sourceFav.name || 'Group';
      const newFolderId = await onCreateFolder({
        name: defaultName,
        memberIds: [target.favId, sourceFavId]
      });
      if (newFolderId != null) {
        setPendingRenameId(newFolderId);
        setFlashFolderId(newFolderId);
        setTimeout(() => setFlashFolderId(null), 350);
      }
      return;
    }

    // Drop chip onto an existing folder → move into it.
    if (target.kind === 'folder') {
      if (!onMoveFavorite) return;
      await onMoveFavorite(sourceFavId, { folderId: target.folderId, position: -1 });
      setFlashFolderId(target.folderId);
      setTimeout(() => setFlashFolderId(null), 350);
      return;
    }
  }, [drag, favorites, topLevel, onCreateFolder, onMoveFavorite, onReorderTopLevel]);
}
