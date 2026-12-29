// Which requests the streams process answers itself. Everything else goes to the main server.
//
// Not here, although they start with /api/stream: the progress events of an add
// (/api/stream/:sessionId) and /api/stream/xtream/:sessionId/..., because both read the main
// server's memory.
const LIVE = /^\/(?:api\/)?stream\/(?!xtream\/[^/]+\/[^/]+\/[^/]+\/?$)[^/]+\/.+/;
const OTHERS = [
  /^\/(?:api\/)?stream\/diagnostics\/?$/,
  /^\/api\/stream\/hls\//,
  /^\/api\/vod-stream(?:\/|$)/,
  /^\/api\/xtream\/(?:live|stream)\//, // the Xtream output's channels, as VLC and TVs open them
];

const isStreamPath = (path) => LIVE.test(path) || OTHERS.some((re) => re.test(path));

module.exports = { isStreamPath };
