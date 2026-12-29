const logger = require('../../../config/logger');

// Collapse duplicates: the same channel name carried by multiple of
// the user's accounts on the same upstream host is the same stream
// with different credentials. Probing all copies in parallel hits
// one host with N identical ffprobes and burns time on identical
// failures. Keep the first occurrence per (name, host).
function collapseCopies(channels, batchNum) {
  const hostOf = (url) => {
    if (!url) return '';
    try { return new URL(url).host.toLowerCase(); }
    catch { return ''; }
  };
  const seenKeys = new Set();
  const beforeDedupe = channels.length;
  channels = channels.filter((c) => {
    const key = `${(c.name || '').toLowerCase().trim()}::${hostOf(c.source_url || c.url)}`;
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    return true;
  });
  if (beforeDedupe > channels.length) {
    logger.info(`[Batch ${batchNum + 1}] Collapsed ${beforeDedupe - channels.length} duplicate (name,host) channels; ${channels.length} unique remain`);
  }
  return channels;
}

module.exports = { collapseCopies };
