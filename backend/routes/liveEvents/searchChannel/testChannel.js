const axios = require('axios');
const { execFileAsync, httpAgent, httpsAgent } = require('../../../utils/streamAgents');
const { slotsFor } = require('../../../services/vodSlots');

// Working copies on accounts with a free connection first, then rank order.
const byRoom = (a, b) => (a.full ? 1 : 0) - (b.full ? 1 : 0) || a.index - b.index;

/** Returns testSingleChannel(channel, index): does this copy really play? Stops when abortCtl fires. */
function createChannelTester({ userId, abortCtl }) {
  // Helper function to test a single channel
  return async (channel, index) => {
    try {
      // Accounts whose connections are all in use (2026-11-28): other people on a shared
      // account can starve another stream (USA Reelz on two accounts at 2/2 lagged and was
      // refreshed 30 times). Not skipped, since a full account can still play well (661 at
      // 2/2 did), but a working copy on an account with room is preferred (byRoom).
      const slot = (await slotsFor(userId, [channel.source_id]))[channel.source_id];
      const full = slot?.state === 'full';
      let testUrl = channel.url;

      // Build proper URL for XTREAM sources
      if (channel.source_type === 'xtream' && channel.source_url && channel.source_username && channel.source_password) {
        const baseUrl = channel.source_url.replace(/\/$/, '');
        const streamId = channel.url.split('/').pop();
        testUrl = `${baseUrl}/live/${channel.source_username}/${channel.source_password}/${streamId}`;
      }

      // Handle Stalker portals
      if (channel.source_type === 'stalker' && testUrl.includes('portal.php') && testUrl.includes('action=create_link')) {
        try {
          const createLinkResponse = await axios.get(testUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3',
              'X-User-Agent': 'Model: MAG250; Link: WiFi',
              'Cookie': `mac=${channel.source_mac || '00:1A:79:00:00:00'}; stb_lang=en; timezone=America/New_York`
            },
            timeout: 5000,
            httpAgent,
            httpsAgent,
            // Wired to the cancel signal so an in-flight Stalker
            // create_link doesn't keep the request handler busy
            // after the modal Cancel.
            signal: abortCtl.signal
          });

          const linkData = createLinkResponse.data;
          if (linkData?.js?.cmd) {
            const freshCmd = linkData.js.cmd;
            const match = freshCmd.match(/ffmpeg\s+(.+)/);
            if (match && match[1]) {
              let freshUrl = match[1];

              const originalCmdMatch = testUrl.match(/cmd=([^&]+)/);
              if (originalCmdMatch) {
                const originalCmd = decodeURIComponent(originalCmdMatch[1]);
                const originalStreamMatch = originalCmd.match(/stream=([^&]+)/);
                if (originalStreamMatch && (freshUrl.includes('stream=&') || freshUrl.match(/stream=(?:&|$)/))) {
                  freshUrl = freshUrl.replace(/stream=(&|$)/, `stream=${originalStreamMatch[1]}$1`);
                }
              }

              testUrl = freshUrl;
            }
          }
        } catch (stalkerError) {
          return { success: false, reason: `Stalker refresh failed: ${stalkerError.message}`, index };
        }
      }

      // Validate with ffprobe — SUSTAINED-delivery probe.
      // The old args (`-read_intervals %+#1` + header-only -show_streams)
      // returned the instant ffprobe demuxed the FIRST packet, so a
      // provider that serves one chunk then stalls (the exact
      // proxpanel.cc "first chunk received → Operation timed out" pattern
      // in the logs) passed as "working" and got handed to the player,
      // which then froze. We now force reading ~4s of real packets
      // (-show_packets + -read_intervals '%+4'); a mid-stream stall trips
      // -rw_timeout (5s socket-idle) → ffprobe exits non-zero → the catch
      // below marks it failed instead of returning a dead stream.
      const ffprobeArgs = [
        '-v', 'error',
        '-print_format', 'json',
        '-show_streams',
        '-show_packets',
        '-read_intervals', '%+4',
        '-rw_timeout', '5000000'
      ];

      if (channel.source_type === 'stalker') {
        ffprobeArgs.push('-headers', `Cookie: mac=${channel.source_mac}; stb_lang=en\r\nUser-Agent: Mozilla/5.0 (QtEmbedded; U; Linux; C)`);
      }

      ffprobeArgs.push(testUrl);

      const { stdout } = await execFileAsync('ffprobe', ffprobeArgs, {
        timeout: 12000, // headroom for the ~4s sustained read + connect (was 5000)
        maxBuffer: 1024 * 1024,
        // Cancel-from-modal: abortCtl is wired to req 'close' above.
        // When triggered, Node sends SIGTERM to the ffprobe child and
        // execFileAsync rejects with AbortError — way faster than
        // waiting for the 5s timeout to expire. The catch below
        // turns the AbortError into a non-success result and the
        // outer Promise.all unblocks immediately.
        signal: abortCtl.signal
      });

      const probeData = JSON.parse(stdout);
      const videoStream = probeData.streams && probeData.streams.find(s => s.codec_type === 'video');
      const hasAudio = probeData.streams && probeData.streams.some(s => s.codec_type === 'audio');
      // Sustained-delivery floor: count video packets actually demuxed in
      // the ~4s window. A healthy live stream yields 60-200+; a stream
      // that connected but then stalled yields a handful (or trips
      // -rw_timeout above and never reaches here). Require a floor so
      // "first chunk then dead" no longer counts as working.
      const MIN_VIDEO_PACKETS = 15;
      const videoPackets = Array.isArray(probeData.packets)
        ? probeData.packets.filter(p => p.codec_type === 'video').length
        : 0;

      if (videoStream && videoPackets >= MIN_VIDEO_PACKETS) {
        const streamHeight = videoStream.height || 0;
        return { success: true, height: streamHeight, hasAudio, channel, index, full };
      }
      if (videoStream) {
        return { success: false, reason: `Stream stalled — only ${videoPackets} video packets in 4s`, index };
      }

      return { success: false, reason: hasAudio ? 'Audio-only stream (no video)' : 'No video stream', index };
    } catch (error) {
      return { success: false, reason: error.message.split('\n')[0], index };
    }
  };
}

module.exports = { byRoom, createChannelTester };
