/**
 * Plays a list's channel to a TV app: the best feed, and when it gives no picture, the next one.
 * The app sees one slow start instead of an error.
 *
 * Once a feed plays, ffmpeg reopens the provider's connection by itself. If it still ends, the feed
 * rests and the response closes: TV apps reopen a live channel, and that starts on another feed.
 * (Joining two feeds in one response would jump the clock, which many TV players freeze on.)
 */
const { spawn } = require('child_process');
const logger = require('../../config/logger');
const metricsService = require('../metricsService');
const { liveInputArgs } = require('../liveInputArgs');
const { rest } = require('./feeds');
const { playableUrl, STB_AGENT, cookieFor } = require('./stalkerLink');

const START_MS = Number(process.env.TV_START_MS) || 8000; // no picture by then: next feed
const QUIET_MS = Number(process.env.TV_QUIET_MS) || 25000;
const MAX_FEEDS = 6;
const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/96.0.4664.110 Safari/537.36';

function ffmpegArgs(url, feed) {
  const stalker = feed.source_type === 'stalker';
  const headers = stalker ? ['-headers', `X-User-Agent: Model: MAG250; Link: WiFi\r\nCookie: ${cookieFor(feed.source_mac)}\r\n`] : [];
  return [
    '-hide_banner', '-loglevel', 'error',
    '-user_agent', stalker ? STB_AGENT : BROWSER, ...headers,
    '-reconnect', '1', '-reconnect_at_eof', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1',
    '-reconnect_delay_max', '8', '-reconnect_max_retries', '4', '-rw_timeout', '8000000',
    ...liveInputArgs(), '-i', url,
    '-map', '0:v:0?', '-map', '0:a?', '-c', 'copy', '-copyts', '-muxdelay', '0', '-f', 'mpegts', 'pipe:1'
  ];
}

/** Plays one feed to `res`. Resolves 'no picture' or 'ended'; a player that leaves is 'left'. */
async function playFeed(feed, channel, res, key) {
  let url;
  try { url = await playableUrl(feed); } catch (err) { return { result: 'no picture', why: err.message }; }
  if (res.destroyed) return { result: 'left' };

  return new Promise((resolve) => {
    const proc = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ffmpegArgs(url, feed), { stdio: ['ignore', 'pipe', 'pipe'] });
    let playing = false;
    let stderr = '';
    let timer = null;
    const finish = (result, why) => {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      res.off('close', left);
      proc.kill('SIGKILL');
      if (playing) metricsService.trackStreamEnd(key);
      resolve({ result, why });
    };
    const left = () => finish('left');
    const ran = (why) => finish(playing ? 'ended' : 'no picture', why);
    const wait = (ms) => { clearTimeout(timer); timer = setTimeout(() => ran(`nothing for ${ms / 1000}s`), ms); };
    wait(START_MS);
    res.on('close', left);

    proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-600); });
    proc.on('error', (err) => ran(err.message));
    proc.on('close', (code) => ran(stderr.trim().split('\n').pop() || `ffmpeg ended (${code})`));
    proc.stdout.on('data', (chunk) => {
      if (!timer) return;
      if (!playing) {
        playing = true;
        res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
        metricsService.trackStreamStart(key, {
          channel: channel.name, channelId: String(channel.id), source: 'TV list', sourceId: feed.sourceId, type: 'xtream_api'
        });
      }
      metricsService.trackBandwidth(key, chunk.length, 0);
      if (res.write(chunk)) { wait(QUIET_MS); return; }
      proc.stdout.pause();
      clearTimeout(timer); // the player is reading slowly, or paused: that is not the feed's fault
      timer = setTimeout(() => { left(); res.destroy(); }, 10 * 60e3);
      res.once('drain', () => { if (timer) { proc.stdout.resume(); wait(QUIET_MS); } });
    });
  });
}

async function play({ channel, feeds }, res) {
  const tries = feeds.slice(0, MAX_FEEDS);
  for (const [i, feed] of tries.entries()) {
    if (res.destroyed) return;
    const key = `tv_${channel.id}_${Date.now()}`;
    const { result, why } = await playFeed(feed, channel, res, key);
    if (result === 'left') return;
    rest(feed, { played: result === 'ended' });
    logger.warn(`[tv] ${channel.name}: account ${feed.sourceId} ${result} (${why}), feed ${i + 1} of ${tries.length}`);
    if (result === 'ended') { res.end(); return; }
  }
  if (!res.headersSent) res.status(503).json({ error: tries.length ? 'None of this channel\'s feeds play right now' : 'This channel has no feeds' });
}

module.exports = { play };
