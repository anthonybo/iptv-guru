const epgMatchService = require('../../services/epgMatchService');

// A user's matched channels in the shape the playlist builders use: one row per
// match, from the match's own account (see epgMatchService.getMatchedChannelRows).
const matchedChannelsFor = async (userId) => (await epgMatchService.getMatchedChannelRows(userId)).map((ch) => ({
  iptv_channel_id: ch.iptv_channel_id,
  epg_channel_id: ch.epg_channel_id,
  use_dummy_epg: ch.use_dummy_epg ? 1 : 0,
  name: ch.name,
  logo: ch.logo_url,
  url: ch.stream_url,
  group_title: ch.group_title,
  enable_live_prefix: ch.enable_live_prefix ? 1 : 0,
  source_id: ch.source_id,
  source_name: ch.src_name,
  source_url: ch.src_url,
  source_username: ch.src_username,
  source_password: ch.src_password,
  source_type: ch.src_type,
  auto_detect_live: ch.auto_detect_live ? 1 : 0
}));

module.exports = { matchedChannelsFor };
