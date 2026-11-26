/** Watch page constants and pure helpers. */
import { getToken } from '../MultiView/slateData';

const MIN = 60 * 1000;
const SPAN_MIN = 150;
const STEP_MIN = 30;
const ROWS = 5;
const MAX_REMOUNT_CYCLES = 2;
const PROBE_CONCURRENCY = 2;
const REFRESH_MS = 5 * MIN;
const PLAYBACK_KEY = 'watch.playback';
const VOLUME_KEY = 'watch.volume';

const PLAYBACK = [
  { id: 'mpegts-player', label: 'TS', hint: 'Default. Plays the raw stream' },
  { id: 'hls-player', label: 'HLS', hint: 'For feeds that only offer HLS' },
  { id: 'hls-stream', label: 'HLS remux', hint: 'Remuxed by the server; steadier on bad feeds' },
  { id: 'test-video', label: 'Test video', hint: 'Checks the player itself' }
];

// Why the player gave up on a feed, in words.
const REASONS = {
  no_play_timeout: 'never started',
  stale: 'stopped sending video',
  timeout_exhausted: 'kept dropping',
  buffer_drained: 'ran out of video'
};

const t = (d) => new Date(d).getTime();
const fmt = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtTick = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
const floorTo = (ms, step) => Math.floor(ms / (step * MIN)) * step * MIN;
const hostOf = (s) => String(s || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
const feedKey = (f) => `${f?.sourceId}|${f?.id}`;
const norm = (s) => String(s || '').toLowerCase()
  .replace(/\b(hd|fhd|uhd|4k|sd|us|usa|channel|network|tv)\b/g, '')
  .replace(/[^a-z0-9]/g, '');
const auth = () => ({ headers: { Authorization: `Bearer ${getToken()}` } });
const programAt = (list, at) => list.find(p => t(p.start) <= at && t(p.stop) > at) || null;
const nextAfter = (list, p, at) => (p ? list.find(x => t(x.start) >= t(p.stop)) : list.find(x => t(x.start) > at)) || null;

/** The guide channel this stream belongs to: an exact key from the guide, else its tvg-id, else its name. */
function findGuideChannel(channels, sel) {
  if (!sel || !channels.length) return null;
  if (sel.guideKey) {
    const hit = channels.find(c => c.key === sel.guideKey);
    if (hit) return hit;
  }
  const tvg = String(sel.tvgId || '').toLowerCase();
  if (tvg) {
    const hit = channels.find(c => c.epgChannelId.toLowerCase() === tvg);
    if (hit) return hit;
  }
  const n = norm(sel.name);
  return n ? channels.find(c => norm(c.name) === n) || null : null;
}

function readingOf(q) {
  if (!q || q.status === 'testing') return null;
  if (q.status !== 'passed') return null;
  const kbps = q.videoKbps;
  return [
    q.resolution && q.resolution !== 'unknown' ? q.resolution : (q.height ? `${q.height}p` : null),
    q.fps ? `${q.fps % 1 === 0 ? q.fps : q.fps.toFixed(2)} fps` : null,
    kbps ? (kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${kbps} kbps`) : null,
    q.speed != null ? `${q.speed.toFixed(1)}× speed` : null
  ].filter(Boolean).join(' · ');
}

export {
  MIN, SPAN_MIN, STEP_MIN, ROWS, MAX_REMOUNT_CYCLES, PROBE_CONCURRENCY, REFRESH_MS, PLAYBACK_KEY, VOLUME_KEY,
  PLAYBACK, REASONS,
  t, fmt, fmtTick, floorTo, hostOf, feedKey, norm, auth, programAt, nextAfter,
  findGuideChannel, readingOf
};
