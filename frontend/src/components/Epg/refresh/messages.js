// ─── Helpers ──────────────────────────────────────────────────────────
export const extractDomain = (url) => {
  if (!url) return '';
  try {
    return new URL(url).host.toLowerCase().replace(/^www\./, '');
  } catch {
    return String(url).replace(/^https?:\/\//, '').split('/')[0];
  }
};

export const formatInt = (n) => {
  if (n == null || Number.isNaN(Number(n))) return '—';
  return Number(n).toLocaleString();
};

// Compact rendering for large counts in tight spaces.
export const formatCompact = (n) => {
  if (n == null || Number.isNaN(Number(n))) return '—';
  const v = Number(n);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(0)}k`;
  return String(v);
};

// Format an elapsed-ms duration as `mm:ss` or `h:mm:ss` for the
// always-on refresh timer. Used by the header strip and the
// minimized dock — both should agree on the same wall-clock value.
export const formatElapsed = (ms) => {
  if (!ms || ms < 0) return '00:00';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

// Extract a source name from any message format the backend emits.
// Listed in priority order — first match wins. The bracket prefix
// is the ground truth when present, but during the early phases of
// a refresh ("Processing source 1/18: X", "Downloading X...",
// "Clearing old data for X...") the message has the name in plain
// text without brackets, and we still want to surface it.
export const extractSourceName = (message) => {
  if (!message || typeof message !== 'string') return null;
  // Strongest: bracket prefix from the parser ([X] Parsed N channels…)
  const bracket = message.match(/^\s*\[([^\]]+)\]/);
  if (bracket) return bracket[1].trim();
  // "Processing source 7/18: EPG Share 01 - All Sources"
  const processing = message.match(/Processing source \d+\/\d+:\s*(.+?)\s*$/);
  if (processing) return processing[1].trim();
  // "Downloading EPG.pw - US..."
  const downloading = message.match(/^Downloading\s+(.+?)(?:\.\.\.|\.{3}|$)/);
  if (downloading) return downloading[1].trim();
  // "Parsing EPG.pw - US..."
  const parsing = message.match(/^Parsing\s+(.+?)(?:\.\.\.|\.{3}|$)/);
  if (parsing) return parsing[1].trim();
  // The background sync's own steps: "Checking X", "Reading X", "Loading X"
  const step = message.match(/^(?:Checking|Reading|Loading)\s+(.+?)\s*$/);
  if (step) return step[1].trim();
  // "Clearing old data for X..."
  const clearing = message.match(/Clearing old data for\s+(.+?)(?:\.\.\.|\.{3}|$)/);
  if (clearing) return clearing[1].trim();
  // "✓ Completed X: 1234 channels, 5678 programs"
  const completed = message.match(/(?:✓|✔)\s*Completed\s+(.+?):/);
  if (completed) return completed[1].trim();
  // "✗ Failed X: <error>"
  const failed = message.match(/(?:✗|✖)\s*Failed\s+(.+?):/);
  if (failed) return failed[1].trim();
  return null;
};

// Pull live numeric counts AND the active source name out of the
// rolling SSE message so the active source can display ticking
// values regardless of whether the parent's sources[].status state
// has caught up.
export const extractLiveCounts = (message) => {
  if (!message || typeof message !== 'string') return null;

  const sourceName = extractSourceName(message);

  const parsed = message.match(/Parsed ([\d,]+) channels?, ([\d,]+) programs?/i);
  if (parsed) {
    return { phase: 'parsing', channels: parsed[1], programs: parsed[2], sourceName };
  }
  const inserted = message.match(/Inserted ([\d,]+) channels?/i);
  if (inserted) {
    return { phase: 'inserting', channels: inserted[1], sourceName };
  }
  const downloaded = message.match(/Downloaded ([\d.]+)\s*MB/i);
  if (downloaded) {
    return { phase: 'downloading', mb: downloaded[1], sourceName };
  }
  // No numeric counts in this message but we still recovered a name
  // ("Processing source X/Y: …", "Downloading …", etc.).
  if (sourceName) {
    return { phase: 'preparing', sourceName };
  }
  return null;
};
