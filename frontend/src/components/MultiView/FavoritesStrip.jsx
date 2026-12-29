import React, { useEffect, useMemo, useRef, useState } from 'react';
import './FavStrip/injectStyles';
import {
  dlog, railFor, subtitleFor, hostOf, DT_MIME, encodeDrag, decodeDrag, buildTopLevel
} from './FavStrip/favStripHelpers';
import useFavStripDrop from './FavStrip/useFavStripDrop';
import Chip from './FavStrip/Chip';
import FolderChip from './FavStrip/FolderChip';
import FolderPopover from './FavStrip/FolderPopover';
import { DropSeparator, ScrollEdge, EmptyHint } from './FavStrip/StripBits';

export { computePresetCounts } from './FavStrip/favStripHelpers';

/**
 * FavoritesStrip — slim horizontal rail of "preset" chips.
 *
 * AESTHETIC DIRECTION: Industrial Control Surface.
 * Think Bloomberg terminal × Eurorack panel. Folders are NOT cute iOS
 * blobs — they're literal "stacked-card" affordances with offset shadow
 * layers behind them, mono-tabular count badges in brackets, and amber
 * accents that read as "active/alert" not "decoration". Animations are
 * crisp (150–200ms, cubic-bezier(0.4,0,0.2,1)), never bouncy.
 *
 * ───────────────────────────────────────────────────────────────────
 * Props
 * ───────────────────────────────────────────────────────────────────
 *   favorites          — array. Each: { id, name, logo, sourceType,
 *                        sourceId, channelId, sourceName, sourceUrl,
 *                        sourceUsername, sourceMac, position,
 *                        folderId?, folderPosition? }
 *   folders            — array of folders: { id, name, color?, position }
 *                        Pass empty array if the backend hasn't shipped
 *                        folders yet — the strip degrades to the
 *                        flat-rail behaviour from before.
 *   streams, streamOrder — same as before, drives the live-tile badge.
 *   onPlay(favorite)   — caller wires to addToMultiview + bumpPlayed
 *   onRemove(id)       — remove a favorite outright
 *   onCreateFolder({ name, memberIds }) → Promise<folderId>
 *                        Caller persists, returns the new folder id.
 *   onRenameFolder(folderId, name) → Promise
 *   onDeleteFolder(folderId) → Promise
 *                        Children fall back to top-level (folder_id=null).
 *   onMoveFavorite(favId, { folderId, position }) → Promise
 *                        null folderId = move out to top level.
 *
 * The component is purely presentational; all mutation is deferred to
 * the parent. Folders are derived from `folders` + `favorites.folderId`.
 *
 * ───────────────────────────────────────────────────────────────────
 * HTML5 DnD gotchas baked in below
 * ───────────────────────────────────────────────────────────────────
 *   • dragover MUST preventDefault or `drop` never fires.
 *   • setDragImage must run synchronously inside dragstart on an
 *     element already in the DOM — we use the chip element itself.
 *   • dragleave bubbles from children; we track a depth counter per
 *     target to avoid flicker.
 *   • The dragged element's click event is suppressed by the browser
 *     when a drag actually occurs (≥3px movement), so plain click
 *     still works for play (no separate "drag handle" required).
 *   • Touch devices don't fire HTML5 DnD — folders can still be
 *     created on touch via the "+" affordance in the popover (TBD;
 *     left as a follow-up — current implementation is mouse-first).
 *   • dataTransfer payloads are coerced to strings — we JSON-encode
 *     to preserve { kind, favId, fromFolderId }.
 *
 * ───────────────────────────────────────────────────────────────────
 * Backend additions (separate PR — included here as a doc anchor)
 * ───────────────────────────────────────────────────────────────────
 *   New table:
 *     channel_favorite_folders (
 *       id SERIAL PK,
 *       user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 *       name VARCHAR(80) NOT NULL,
 *       color VARCHAR(16),
 *       position INT NOT NULL DEFAULT 0,
 *       created_at TIMESTAMP NOT NULL DEFAULT now()
 *     );
 *   Migration on channel_favorites:
 *     ADD COLUMN folder_id INT REFERENCES channel_favorite_folders(id)
 *                ON DELETE SET NULL,
 *     ADD COLUMN folder_position INT NOT NULL DEFAULT 0;
 *     CREATE INDEX idx_channel_favorites_user_folder
 *       ON channel_favorites(user_id, folder_id, folder_position);
 *   Endpoints:
 *     POST   /api/favorites/folders               → create
 *     PATCH  /api/favorites/folders/:id           → rename / reorder
 *     DELETE /api/favorites/folders/:id           → unsetfolder_id on children
 *     PATCH  /api/favorites/:favId/move           → body { folderId, position }
 *                                                   null folderId = top level
 *   GET /api/favorites response shape changes:
 *     { favorites: [...], folders: [...] }
 */

const FavoritesStrip = ({
  favorites = [],
  folders = [],
  streams = [],
  streamOrder = {},
  onPlay,
  onRemove,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveFavorite,
  // Unified top-level reorder: receives [{ kind: 'chip' | 'folder', id }]
  // in the desired order and persists positions across both tables.
  onReorderTopLevel
}) => {
  const [playingKey, setPlayingKey] = useState(null);
  const [removingId, setRemovingId] = useState(null);
  const railRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // Drag state — one source of truth. While a drag is active, this
  // describes what's being dragged, where, and what intent the user
  // is currently expressing (merge into a chip, drop on a folder,
  // remove from a folder, reorder).
  const [drag, setDrag] = useState(null);
  // shape: { sourceFavId, fromFolderId, overTargetId, overKind, intent }

  // Open folder popover — only one open at a time. Stores the folder id.
  const [openFolderId, setOpenFolderId] = useState(null);

  // Folder that just got created (or chip whose folder was just
  // renamed) — focus inline rename input.
  const [pendingRenameId, setPendingRenameId] = useState(null);

  // Folder that should flash (just merged into) — clears 350ms later.
  const [flashFolderId, setFlashFolderId] = useState(null);

  // ── Scroll affordances on the rail ────────────────────────────────
  useEffect(() => {
    const el = railRef.current;
    if (!el) return undefined;
    const update = () => {
      setCanScrollLeft(el.scrollLeft > 2);
      setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [favorites, folders]);

  // ── Live-slot map: which fav is in which multi-view tile ──────────
  const liveSlots = useMemo(() => {
    const map = new Map();
    streams.forEach((s, i) => {
      const sk = `${s.sourceId}_${s.id}_${s._refreshKey || ''}`;
      const visualOrder = streamOrder?.[sk] ?? i;
      map.set(`${s.sourceId}::${s.id}`, visualOrder + 1);
    });
    return map;
  }, [streams, streamOrder]);

  // ── Top-level item list (chips + folders interleaved by position) ─
  const topLevel = useMemo(
    () => buildTopLevel(favorites, folders),
    [favorites, folders]
  );

  // For the count label: top-level item count vs total channel count.
  const totalChannelCount = favorites.length;
  const topLevelCount = topLevel.length;

  // ── Action handlers ───────────────────────────────────────────────
  const handlePlay = async (fav) => {
    if (!onPlay || playingKey || removingId === fav.id) return;
    const key = `${fav.sourceId}::${fav.channelId}`;
    setPlayingKey(key);
    try {
      await onPlay(fav);
      // Close any open folder once a play succeeds — gives clear feedback.
      setOpenFolderId(null);
    } finally {
      setPlayingKey(null);
    }
  };

  const handleRemove = async (fav) => {
    if (!onRemove || removingId) return;
    setRemovingId(fav.id);
    try { await onRemove(fav.id); }
    finally { setRemovingId(null); }
  };

  const handleDrop = useFavStripDrop({
    drag, setDrag, favorites, topLevel, setPendingRenameId, setFlashFolderId,
    onCreateFolder, onMoveFavorite, onReorderTopLevel
  });

  // Strip-level drop zone catches "drag-from-popover, drop on rail"
  // = remove from folder. We attach handlers to the rail container.
  const onStripDragOver = (e) => {
    if (!drag || drag.fromFolderId == null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };
  const onStripDrop = (e) => {
    if (!drag) return;
    const payload = decodeDrag(e);
    if (!payload || payload.fromFolderId == null) return;
    e.preventDefault();
    handleDrop({ kind: 'strip-background' });
  };

  const scrollBy = (dir) => {
    const el = railRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(220, el.clientWidth * 0.6), behavior: 'smooth' });
  };

  // ── Empty state ───────────────────────────────────────────────────
  if (favorites.length === 0 && folders.length === 0) {
    return <EmptyHint />;
  }

  // The folder currently in the popover (or null).
  const openFolder = topLevel.find(
    (it) => it.kind === 'folder' && it.folder.id === openFolderId
  );

  return (
    <div className="relative h-full flex items-stretch">
      {/* Optional count label slot — wire from MultiViewTopBar if you
          want this to live inside the strip; otherwise the topbar's
          own "PRESETS · NN" can read from the same favorites/folders
          arrays and stay consistent. */}

      {canScrollLeft && (
        <ScrollEdge dir={-1} onClick={() => scrollBy(-1)} anyDragging={!!drag} />
      )}
      {canScrollRight && (
        <ScrollEdge dir={+1} onClick={() => scrollBy(+1)} anyDragging={!!drag} />
      )}

      <div
        ref={railRef}
        onDragOver={onStripDragOver}
        onDrop={onStripDrop}
        className="flex items-stretch overflow-x-auto pr-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden snap-x"
        style={{ scrollPaddingLeft: '0.5rem', scrollPaddingRight: '0.5rem' }}
      >
        {topLevel.map((item, idx) => {
          const sepBefore = (
            <DropSeparator
              key={`sep-${idx}`}
              position={idx}
              isEdge={idx === 0}
              isActive={!!drag}
              isHovered={
                drag && drag.overKind === 'separator' &&
                drag.overTargetId === idx
              }
              onDragEnter={() =>
                setDrag((d) => d && { ...d, overTargetId: idx, overKind: 'separator', intent: 'reorder' })
              }
              onDragLeave={() =>
                setDrag((d) => d && (d.overTargetId === idx && d.overKind === 'separator' ? { ...d, overTargetId: null, overKind: null, intent: null } : d))
              }
              onDrop={() => {
                dlog('SEPARATOR drop', { position: idx, sourceKind: drag?.sourceKind });
                handleDrop({ kind: 'separator', position: idx });
              }}
            />
          );

          if (item.kind === 'folder') {
            const isDragSourceFolder = drag && drag.sourceKind === 'folder' && drag.sourceFolderId === item.folder.id;
            return (
              <React.Fragment key={`fld-${item.folder.id}`}>
                {sepBefore}
                <FolderChip
                  folder={item.folder}
                  children={item.children}
                  isOpen={openFolderId === item.folder.id}
                  isRenamePending={pendingRenameId === item.folder.id}
                  isFlashing={flashFolderId === item.folder.id}
                  isDragHovered={
                    drag &&
                    drag.overKind === 'folder' &&
                    drag.overTargetId === item.folder.id
                  }
                  isDragSource={isDragSourceFolder}
                  anyDragging={!!drag}
                  onToggleOpen={() =>
                    setOpenFolderId((cur) => (cur === item.folder.id ? null : item.folder.id))
                  }
                  onCommitRename={async (newName) => {
                    setPendingRenameId(null);
                    if (newName && onRenameFolder && newName !== item.folder.name) {
                      await onRenameFolder(item.folder.id, newName);
                    }
                  }}
                  onCancelRename={() => setPendingRenameId(null)}
                  onRequestRename={() => setPendingRenameId(item.folder.id)}
                  onPlayFirstChild={async () => {
                    const sorted = [...item.children].sort((a, b) => {
                      const ta = a.lastPlayedAt ? new Date(a.lastPlayedAt).getTime() : 0;
                      const tb = b.lastPlayedAt ? new Date(b.lastPlayedAt).getTime() : 0;
                      return tb - ta;
                    });
                    if (sorted[0]) handlePlay(sorted[0]);
                  }}
                  onDragStart={(e) => {
                    dlog('FOLDER dragstart', { folderId: item.folder.id, name: item.folder.name });
                    // Folder is now draggable for reorder.
                    const payload = { kind: 'folder', folderId: item.folder.id };
                    e.dataTransfer.setData(DT_MIME, encodeDrag(payload));
                    e.dataTransfer.setData('text/plain', encodeDrag(payload));
                    e.dataTransfer.effectAllowed = 'move';
                    setDrag({
                      sourceKind: 'folder',
                      sourceFolderId: item.folder.id,
                      sourceFavId: null,
                      fromFolderId: null,
                      overTargetId: null,
                      overKind: null,
                      intent: null
                    });
                    setOpenFolderId(null);
                  }}
                  onDragEnd={() => {
                    dlog('FOLDER dragend', { folderId: item.folder.id });
                    setDrag(null);
                  }}
                  onDragEnterTarget={() =>
                    setDrag((d) => {
                      if (!d) return d;
                      // Folder→folder is a REORDER, not a merge.
                      if (d.sourceKind === 'folder') {
                        return { ...d, overTargetId: idx, overKind: 'separator', intent: 'reorder' };
                      }
                      return { ...d, overTargetId: item.folder.id, overKind: 'folder', intent: 'add-to-folder' };
                    })
                  }
                  onDragLeaveTarget={() =>
                    setDrag((d) => {
                      if (!d) return d;
                      if (d.sourceKind === 'folder' && d.overTargetId === idx && d.overKind === 'separator') {
                        return { ...d, overTargetId: null, overKind: null, intent: null };
                      }
                      if (d.overTargetId === item.folder.id) {
                        return { ...d, overTargetId: null, overKind: null, intent: null };
                      }
                      return d;
                    })
                  }
                  onDropTarget={() => {
                    dlog('FOLDER drop target', { targetFolderId: item.folder.id, idx, sourceKind: drag?.sourceKind });
                    if (drag && drag.sourceKind === 'folder') {
                      handleDrop({ kind: 'separator', position: idx });
                      return;
                    }
                    handleDrop({ kind: 'folder', folderId: item.folder.id });
                  }}
                />
              </React.Fragment>
            );
          }
          // Top-level chip
          const fav = item.fav;
          const key = `${fav.sourceId}::${fav.channelId}`;
          const slot = liveSlots.get(key);
          const isLive = slot != null;
          const isPlaying = playingKey === key;
          const isRemoving = removingId === fav.id;
          const isDragSource = drag && drag.sourceFavId === fav.id;
          const isDragHovered =
            drag &&
            drag.overKind === 'chip' &&
            drag.overTargetId === fav.id;
          return (
            <React.Fragment key={`chip-${fav.id}`}>
              {sepBefore}
              <Chip
                fav={fav}
                isLive={isLive}
                tileSlot={slot}
                isPlaying={isPlaying}
                isRemoving={isRemoving}
                isDragSource={isDragSource}
                isDragHovered={isDragHovered}
                anyDragging={!!drag}
                railClass={railFor(fav.sourceType)}
                subtitle={subtitleFor(fav)}
                host={hostOf(fav.sourceUrl)}
                onPlay={() => handlePlay(fav)}
                onRemove={() => handleRemove(fav)}
                onDragStart={(e) => {
                  const payload = { kind: 'chip', favId: fav.id, fromFolderId: null };
                  e.dataTransfer.setData(DT_MIME, encodeDrag(payload));
                  e.dataTransfer.setData('text/plain', encodeDrag(payload));
                  e.dataTransfer.effectAllowed = 'move';
                  setDrag({
                    sourceKind: 'chip',
                    sourceFavId: fav.id,
                    sourceFolderId: null,
                    fromFolderId: null,
                    overTargetId: null,
                    overKind: null,
                    intent: null
                  });
                }}
                onDragEnd={() => setDrag(null)}
                onDragEnterTarget={() =>
                  setDrag((d) => {
                    if (!d) return d;
                    // Folder→chip is a REORDER (insert before chip).
                    // Surface a "separator-style" indicator at this
                    // chip's leading edge rather than a merge halo.
                    if (d.sourceKind === 'folder') {
                      return { ...d, overTargetId: idx, overKind: 'separator', intent: 'reorder' };
                    }
                    if (d.sourceFavId === fav.id) return d;
                    return { ...d, overTargetId: fav.id, overKind: 'chip', intent: 'create-folder' };
                  })
                }
                onDragLeaveTarget={() =>
                  setDrag((d) => {
                    if (!d) return d;
                    if (d.sourceKind === 'folder' && d.overTargetId === idx && d.overKind === 'separator') {
                      return { ...d, overTargetId: null, overKind: null, intent: null };
                    }
                    if (d.overTargetId === fav.id) {
                      return { ...d, overTargetId: null, overKind: null, intent: null };
                    }
                    return d;
                  })
                }
                onDropTarget={() => {
                  dlog('CHIP drop target', { targetFavId: fav.id, idx, sourceKind: drag?.sourceKind });
                  if (drag && drag.sourceKind === 'folder') {
                    handleDrop({ kind: 'separator', position: idx });
                    return;
                  }
                  handleDrop({ kind: 'chip', favId: fav.id });
                }}
              />
            </React.Fragment>
          );
        })}
        {/* Trailing separator after the last item — lets users drop
            at the very end of the rail. */}
        <DropSeparator
          key="sep-end"
          position={topLevel.length}
          isEdge
          isActive={!!drag}
          isHovered={
            drag && drag.overKind === 'separator' &&
            drag.overTargetId === topLevel.length
          }
          onDragEnter={() =>
            setDrag((d) => d && { ...d, overTargetId: topLevel.length, overKind: 'separator', intent: 'reorder' })
          }
          onDragLeave={() =>
            setDrag((d) => d && (d.overTargetId === topLevel.length && d.overKind === 'separator' ? { ...d, overTargetId: null, overKind: null, intent: null } : d))
          }
          onDrop={() => {
            dlog('SEPARATOR drop (end)', { position: topLevel.length, sourceKind: drag?.sourceKind });
            handleDrop({ kind: 'separator', position: topLevel.length });
          }}
        />
      </div>

      {openFolder && (
        <FolderPopover
          folder={openFolder.folder}
          children={openFolder.children}
          liveSlots={liveSlots}
          playingKey={playingKey}
          removingId={removingId}
          drag={drag}
          railFor={railFor}
          subtitleFor={subtitleFor}
          hostOf={hostOf}
          onClose={() => setOpenFolderId(null)}
          onPlayChild={handlePlay}
          onRemoveChild={handleRemove}
          onRenameFolder={async (name) => {
            if (onRenameFolder) await onRenameFolder(openFolder.folder.id, name);
          }}
          onDeleteFolder={async () => {
            setOpenFolderId(null);
            if (onDeleteFolder) await onDeleteFolder(openFolder.folder.id);
          }}
          onMoveOutOfFolder={async (favId) => {
            if (onMoveFavorite) await onMoveFavorite(favId, { folderId: null, position: -1 });
          }}
          onChildDragStart={(e, fav) => {
            const payload = { kind: 'chip', favId: fav.id, fromFolderId: openFolder.folder.id };
            e.dataTransfer.setData(DT_MIME, encodeDrag(payload));
            e.dataTransfer.setData('text/plain', encodeDrag(payload));
            e.dataTransfer.effectAllowed = 'move';
            setDrag({
              sourceKind: 'chip',
              sourceFavId: fav.id,
              sourceFolderId: null,
              fromFolderId: openFolder.folder.id,
              overTargetId: null,
              overKind: null,
              intent: 'leave-folder'
            });
            dlog('POPOVER child dragstart', { favId: fav.id, fromFolderId: openFolder.folder.id });
          }}
          onChildDragEnd={() => setDrag(null)}
        />
      )}
    </div>
  );
};

export default FavoritesStrip;
