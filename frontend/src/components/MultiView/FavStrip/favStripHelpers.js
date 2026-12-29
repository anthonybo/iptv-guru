import logger from '../../../utils/logger';

// Debug tag for every log line in this file. Filter by this string
// in the backend log to see only the drag/drop pipeline.
const LOG_TAG = '[FavStrip:DnD]';
export const dlog = (msg, ctx = {}) => {
  try {
    // Inline the context JSON in the message string because the
    // backend log file transport doesn't write the Winston `meta`
    // arg. Without this we'd see "handleDrop called" with no payload.
    const tail = ctx && Object.keys(ctx).length ? ' ' + JSON.stringify(ctx) : '';
    logger.info(`${LOG_TAG} ${msg}${tail}`);
  } catch (_) {}
};

// ─── Helpers ──────────────────────────────────────────────────────────

export const railFor = (type) => {
  switch (type) {
    case 'xtream':  return 'from-white/20 to-blue-500';
    case 'stalker': return 'from-white/20 to-purple-500';
    case 'm3u':     return 'from-white/20 to-white/20';
    case 'youtube': return 'from-rose-400 to-red-500';
    default:        return 'from-zinc-500 to-zinc-600';
  }
};

export const subtitleFor = (f) => {
  if (f.sourceType === 'stalker' && f.sourceMac) return f.sourceMac;
  if (f.sourceUsername) return `@${f.sourceUsername}`;
  return f.sourceName || 'Source';
};

export const hostOf = (url) => {
  if (!url) return null;
  try { return new URL(url).host.toLowerCase(); } catch { return null; }
};

// DataTransfer payload schema. We JSON-encode/decode so we can carry
// structured intent across the drag boundary instead of just a string id.
export const DT_MIME = 'application/x-iptv-favstrip+json';
export const encodeDrag = (payload) => JSON.stringify(payload);
export const decodeDrag = (ev) => {
  try {
    const raw = ev.dataTransfer.getData(DT_MIME) || ev.dataTransfer.getData('text/plain');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch { return null; }
};

// Build the top-level item order from favorites + folders.
//
// Output items are tagged: { kind: 'chip', fav } | { kind: 'folder', folder, children }.
// Folders position themselves by `folder.position`; top-level chips
// (folderId == null) position by `favorite.position`. We interleave
// the two by position and break ties by recency.
export function buildTopLevel(favorites, folders) {
  const byFolder = new Map();
  const topLevel = [];

  favorites.forEach((f) => {
    if (f.folderId != null) {
      const arr = byFolder.get(f.folderId) || [];
      arr.push(f);
      byFolder.set(f.folderId, arr);
    } else {
      topLevel.push({ kind: 'chip', fav: f, position: f.position ?? 0 });
    }
  });

  // Sort each folder's children by folder_position then recency
  for (const arr of byFolder.values()) {
    arr.sort((a, b) => (a.folderPosition ?? 0) - (b.folderPosition ?? 0));
  }

  folders.forEach((folder) => {
    topLevel.push({
      kind: 'folder',
      folder,
      children: byFolder.get(folder.id) || [],
      position: folder.position ?? 0
    });
  });

  topLevel.sort((a, b) => a.position - b.position);
  return topLevel;
}

// Expose the count helpers for the parent (MultiViewTopBar) to render
// "PRESETS · NN · MM ch" in sync with this strip's grouping logic.
export const computePresetCounts = (favorites, folders) => {
  const top = buildTopLevel(favorites || [], folders || []);
  return {
    topLevelCount: top.length,
    totalChannelCount: (favorites || []).length,
    folderCount: (folders || []).length
  };
};
