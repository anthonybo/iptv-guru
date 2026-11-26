import apiClient from '../../utils/apiClient';
import { registerSession } from '../../services/SSEService';

export const inputClasses =
  'w-full rounded-xl border border-slate-800/80 bg-slate-900/70 px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/60 disabled:cursor-not-allowed disabled:opacity-60';

export const typeBadge = (type) => {
  const base = 'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold';
  if (type === 'xtream') return `${base} bg-blue-500/20 text-blue-200 border border-blue-500/40`;
  return `${base} bg-purple-500/20 text-purple-200 border border-purple-500/40`;
};

export const typeRailClass = (type, active) => {
  if (type === 'xtream') {
    return active
      ? 'bg-gradient-to-b from-blue-400 via-blue-500 to-blue-600'
      : 'bg-blue-500/30';
  }
  return active
    ? 'bg-gradient-to-b from-purple-400 via-purple-500 to-purple-600'
    : 'bg-purple-500/25';
};

export const normalizeHost = (url) => {
  try { return new URL(url).host.toLowerCase(); } catch { return String(url || '').toLowerCase(); }
};

export const normalizeMac = (mac) => String(mac || '').replace(/[:-]/g, '').toUpperCase();

export const matchExisting = (entry, sources) => {
  if (!entry || !Array.isArray(sources) || sources.length === 0) return null;
  const targetHost = normalizeHost(entry.server);
  if (entry.type === 'xtream') {
    return sources.find((s) =>
      s.type === 'xtream'
      && normalizeHost(s.url) === targetHost
      && String(s.username || '') === String(entry.username || '')
    ) || null;
  }
  if (entry.type === 'stalker') {
    return sources.find((s) =>
      s.type === 'stalker'
      && normalizeHost(s.url) === targetHost
      && normalizeMac(s.mac_address) === normalizeMac(entry.mac)
    ) || null;
  }
  return null;
};

export const formatExpDate = (expDate) => {
  if (!expDate || expDate === 'null') return null;
  const seconds = parseInt(expDate, 10);
  if (!Number.isFinite(seconds)) return null;
  return new Date(seconds * 1000).toLocaleDateString();
};

export const statusMeta = {
  pending: { label: 'Queued', bar: 'bg-slate-600', text: 'text-slate-400' },
  queuing: { label: 'Starting…', bar: 'bg-blue-500', text: 'text-blue-300' },
  loading: { label: 'Loading', bar: 'bg-blue-500', text: 'text-blue-300' },
  done: { label: 'Done', bar: 'bg-emerald-500', text: 'text-emerald-300' },
  failed: { label: 'Failed', bar: 'bg-red-500', text: 'text-red-300' },
};

// Translate raw backend stage names into plain-English labels the user can
// actually read. Unknown stages fall through to the status label (Loading etc.).
export const STAGE_LABELS = {
  starting: 'Connecting to server',
  init: 'Connecting to server',
  checking_cache: 'Checking cache',
  cache_check: 'Checking cache',
  loading_channels: 'Downloading channel list',
  loading_xtream: 'Downloading channel list',
  loading_stalker: 'Downloading channel list',
  parsing_channels: 'Parsing channels',
  channels_loaded: 'Channels loaded',
  loading_epg: 'Loading guide data',
  loading_epg_source: 'Loading guide data',
  processing_epg: 'Matching guide data',
  finalizing: 'Saving to database',
  persisting: 'Saving to database',
  complete: 'Done',
};

export const stageLabel = (state) => {
  if (state.stage && STAGE_LABELS[state.stage]) return STAGE_LABELS[state.stage];
  if (state.stage) {
    // Pretty-print unknown snake_case/dashed stages: "loading_channels" -> "Loading channels"
    const pretty = state.stage.replace(/[_-]+/g, ' ').trim();
    return pretty.charAt(0).toUpperCase() + pretty.slice(1);
  }
  return statusMeta[state.status]?.label || 'Working';
};

export const formatElapsed = (ms) => {
  if (!Number.isFinite(ms) || ms < 0) return '0s';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rs = s % 60;
  return rs === 0 ? `${m}m` : `${m}m ${rs}s`;
};

export const STALL_SOFT_MS = 10000;  // shimmer + "Still working"
export const STALL_HARD_MS = 60000;  // amber notice promoting the message

// Quick heuristic counters so the textarea can show a live recognition
// hint as the user types — without running the actual parser on every
// keystroke. Cheap regex sweeps; the canonical count comes from
// parseBulkSources when Parse is clicked.
export const URL_LIKE = /https?:\/\/[^\s|,]+/gi;
export const MAC_LIKE = /(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}/g;
export const countInputSignals = (text) => {
  if (!text) return { lines: 0, urls: 0, macs: 0 };
  const trimmed = text.replace(/\r/g, '');
  const nonEmpty = trimmed.split('\n').filter((l) => l.trim().length > 0);
  const urls = (trimmed.match(URL_LIKE) || []).length;
  const macs = (trimmed.match(MAC_LIKE) || []).length;
  return { lines: nonEmpty.length, urls, macs };
};

// Cap how many loads run concurrently on the backend. Each load hammers the
// channel table with 500-row INSERT batches; running too many at once hits
// Postgres `statement_timeout` and starves unrelated queries (/api/epg/init etc.).
export const MAX_CONCURRENT = 2;

export const createSession = async () => {
  const res = await apiClient.post('/session/create');
  const sessionId = res?.data?.sessionId;
  if (!sessionId) throw new Error('Failed to create session');
  return sessionId;
};

export const submitEntry = async (entry) => {
  const sessionId = await createSession();
  try {
    await registerSession(sessionId);
  } catch (_err) {
    // Non-fatal — SSE registration isn't required for the backend to process.
  }

  const formData = new FormData();
  formData.append('sessionId', sessionId);
  if (entry.type === 'xtream') {
    formData.append('xtreamServer', entry.server);
    formData.append('xtreamUsername', entry.username);
    formData.append('xtreamPassword', entry.password);
  } else {
    formData.append('portalUrl', entry.server);
    formData.append('macAddress', entry.mac);
  }

  const response = await apiClient.post('/load', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });

  if (!response?.data?.success) {
    throw new Error(response?.data?.error || 'Load request was rejected');
  }
  return sessionId;
};
