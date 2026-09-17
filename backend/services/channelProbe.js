/**
 * channelProbe — validate ONE channel's stream.
 *
 * The multi-view picker can list 200 entries for a channel like "Reelz",
 * one per account across every provider the user has. They are
 * indistinguishable in the list, and most of them are duplicates of wildly
 * different quality: some 1080p, some dead, some the wrong station
 * altogether. Adding one to a tile to find out is the slow way round.
 *
 * This runs the same ffprobe check the per-source stream test uses, for a
 * single channel, so the picker can answer "does this one work, and at what
 * resolution" before it is added.
 *
 * Deliberately not shared with the source-test loop in routes/iptvSources.js
 * yet: that version is tangled with the aggregate counters it updates, and
 * unpicking it is a separate change from adding this capability. The ffprobe
 * arguments below are kept identical on purpose — notably the browser
 * User-Agent, without which many Xtream providers answer .ts requests with
 * HTTP 403 and every probe reports a false negative.
 */
const { execFile } = require('child_process');
const { promisify } = require('util');
const logger = require('../config/logger');

const execFileAsync = promisify(execFile);

const FFPROBE_TIMEOUT_MS = 6000;
const PLAYBACK_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/96.0.4664.110 Safari/537.36';
const STALKER_UA =
  'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3';

/**
 * Credentials live in these URLs. Anything returned to a client or written
 * to a log gets stripped first — the same rule the stream-test drawer needed.
 */
const sanitize = (text) =>
  String(text || '')
    .replace(/(\/(?:live|movie|series)\/)[^/\s]+\/[^/\s]+/gi, '$1[redacted]/[redacted]')
    .replace(/([?&](?:username|password|token|mac)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/https?:\/\/[^\s]*/gi, (m) => (m.length > 60 ? `${m.slice(0, 40)}…` : m))
    .trim();

const classify = (err) => {
  const stderr = err.stderr || '';
  // Never classify from err.message: it begins "Command failed: ffprobe … -timeout
  // 10000000 …", so the echoed argv contains the literal word "timeout" and makes
  // every failure look like one.
  const text = `${stderr} ${String(err.message || '').replace(/^Command failed:[^\n]*/i, '')}`;
  if (err.killed || /timed?\s*out|Connection timed out/i.test(stderr)) {
    return { errorType: 'timeout', error: 'Timed out' };
  }
  if (/40[13]|Forbidden|Unauthorized/i.test(text)) {
    return { errorType: 'auth', error: 'HTTP 403 Forbidden' };
  }
  if (/404|Not Found/i.test(text)) return { errorType: 'notFound', error: 'HTTP 404 Not Found' };
  if (/5XX Server Error|50[0234]/i.test(text)) {
    return { errorType: 'server', error: 'Provider returned a server error' };
  }
  if (/Connection refused|No route to host|Name or service not known/i.test(text)) {
    return { errorType: 'network', error: 'Host unreachable' };
  }
  // ffprobe repeats the URL for each retry; keep the first line only so the
  // picker shows a reason rather than a wall of repeated address.
  const firstLine = sanitize(text).split('\n').map((l) => l.trim()).filter(Boolean)[0] || '';
  return { errorType: 'unknown', error: firstLine.slice(0, 90) || 'Probe failed' };
};

/**
 * Resolve the URL to probe. Prefers the stored stream_url, which carries the
 * provider's real numeric stream id — rebuilding from channel_id breaks on
 * providers that use name-based ids ("AMC.us"), producing .../AMC.us.ts and a
 * 403 for a channel that plays perfectly.
 */
async function resolveStreamUrl(channel) {
  let url = channel.stream_url || channel.url || null;
  let headers = null;

  if (!url && channel.source_type === 'xtream'
      && channel.source_url && channel.source_username && channel.source_password) {
    const streamId = String(channel.channel_id || '').replace(/^xtream_/, '');
    url = `${String(channel.source_url).replace(/\/+$/, '')}/live/${channel.source_username}/${channel.source_password}/${streamId}.ts`;
  }

  if (channel.source_type === 'stalker' && url
      && url.includes('portal.php') && url.includes('action=create_link')) {
    const axios = require('axios');
    const stalkerHeaders = {
      'User-Agent': STALKER_UA,
      'X-User-Agent': 'Model: MAG250; Link: WiFi'
    };
    if (channel.source_mac) {
      stalkerHeaders.Cookie = `mac=${channel.source_mac}; stb_lang=en; timezone=America/New_York`;
    }
    const res = await axios.get(url, { headers: stalkerHeaders, timeout: 8000 });
    const link = res.data?.js?.cmd;
    if (!link) throw Object.assign(new Error('Stalker portal returned no link'), { stderr: '' });
    url = String(link).replace(/^ffmpeg\s+/, '').trim();
    headers = Object.entries(stalkerHeaders).map(([k, v]) => `${k}: ${v}`).join('\r\n');
  }

  return { url, headers };
}

/**
 * @returns {Promise<{status:'passed'|'failed', resolution?:string, codec?:string,
 *                    error?:string, errorType?:string, responseTimeMs:number}>}
 */
async function probeChannel(channel) {
  const startedAt = Date.now();
  try {
    const { url, headers } = await resolveStreamUrl(channel);
    if (!url) {
      return { status: 'failed', errorType: 'noUrl', error: 'No stream URL for this channel', responseTimeMs: 0 };
    }

    const args = [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,codec_name',
      '-of', 'json',
      '-timeout', String(FFPROBE_TIMEOUT_MS * 1000)
    ];
    if (channel.source_type !== 'stalker') args.push('-user_agent', PLAYBACK_UA);
    if (headers) args.push('-headers', headers);
    args.push(url);

    const { stdout } = await execFileAsync('ffprobe', args, {
      timeout: FFPROBE_TIMEOUT_MS + 2000,
      maxBuffer: 1024 * 1024
    });

    const stream = JSON.parse(stdout).streams?.[0];
    const responseTimeMs = Date.now() - startedAt;
    if (!stream) {
      return { status: 'failed', errorType: 'noVideo', error: 'No video stream found', responseTimeMs };
    }
    return {
      status: 'passed',
      resolution: stream.height ? `${stream.height}p` : 'unknown',
      codec: stream.codec_name || null,
      responseTimeMs
    };
  } catch (err) {
    const responseTimeMs = Date.now() - startedAt;
    const { errorType, error } = classify(err);
    logger.debug(`[channelProbe] ${channel.name || channel.channel_id} failed: ${errorType}`);
    return { status: 'failed', errorType, error, responseTimeMs };
  }
}

/**
 * Is ffprobe actually runnable? Distinguishing "the prober is broken" from
 * "this channel is broken" matters: a missing or mis-linked ffprobe would
 * otherwise mark every channel dead. Cached, because the answer only changes
 * when the machine does.
 */
let toolingCache = null;
async function checkProbeTooling() {
  if (toolingCache && Date.now() - toolingCache.at < 60_000) return toolingCache.value;
  let value;
  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 5000, maxBuffer: 256 * 1024 });
    value = { ok: true };
  } catch (err) {
    value = {
      ok: false,
      error: err.code === 'ENOENT'
        ? 'ffprobe is not installed or not on PATH.'
        : `ffprobe is installed but cannot run: ${sanitize(err.message)}`
    };
    logger.error(`[channelProbe] ffprobe unusable: ${value.error}`);
  }
  toolingCache = { at: Date.now(), value };
  return value;
}

module.exports = { probeChannel, checkProbeTooling, sanitize };
