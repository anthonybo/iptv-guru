/**
 * A loaded channel → the row saveChannels writes, for the add paths
 * (detailedProgressService and routes/load.js).
 *
 * The row id is the channel's own id (xtream_<stream_id>, stalker_<id>), never
 * its EPG id. Both add paths used `ch.tvgId || ch.id`, so every channel that
 * shared an EPG id with another collapsed into one when saveChannels dropped
 * "duplicate" ids: a 32,596-channel account kept 27,362, and "SE: Svt1 HD" was
 * saved as channel "svt1.se". The refresh path already used ch.id, so a refresh
 * renamed those channels and broke anything matched to the old ids.
 */
function toDbChannel(ch, source) {
  return {
    id: ch.id || ch.tvgId || ch.name,
    name: ch.name,
    logo: ch.tvgLogo || ch.logo || '',
    url: ch.url,
    group_title: ch.groupTitle || ch.group?.title || ch.group_title || '',
    tvg_id: ch.epgChannelId || ch.tvgId || '',
    tvg_name: ch.name,
    categories: ch.categories || [],
    // Source metadata for multiview
    source_type: source.type,
    source_url: source.url,
    source_username: source.username || null,
    source_password: source.password || null,
    source_mac: source.mac_address || null
  };
}

module.exports = { toDbChannel };
