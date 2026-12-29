// Normalize a favorite row into the same channel shape `onPick`
// expects. Lets us use ONE click handler for both tabs.
export const favoriteToChannel = (f) => ({
  id: f.channelId,
  sourceId: f.sourceId,
  name: f.name,
  logo: f.logo,
  url: f.url,
  sourceType: f.sourceType,
  sourceUrl: f.sourceUrl,
  sourceUsername: f.sourceUsername,
  sourceMac: f.sourceMac,
  sourceName: f.sourceName
});

// ─── Visual helpers (shared with FavoritesStrip / row rendering) ───

export const railFor = (type) => {
  switch (type) {
    case 'xtream':  return 'from-sky-400 to-blue-500';
    case 'stalker': return 'from-violet-400 to-purple-500';
    case 'm3u':     return 'from-emerald-400 to-teal-500';
    default:        return 'from-slate-500 to-slate-600';
  }
};

export const typeLabel = (type) => {
  if (!type) return 'Source';
  return type.charAt(0).toUpperCase() + type.slice(1);
};

export const hostOf = (url) => {
  if (!url) return null;
  try { return new URL(url).host.toLowerCase(); }
  catch { return null; }
};

export const credLabel = (c) => {
  const max = 30;
  const trunc = (s) => (s && s.length > max ? `${s.slice(0, max - 1)}…` : s || '');
  if (c.sourceType === 'stalker' && c.sourceMac) {
    return { kind: 'mac', text: c.sourceMac };
  }
  if (c.sourceUsername) {
    return { kind: 'user', text: trunc(c.sourceUsername) };
  }
  return null;
};
