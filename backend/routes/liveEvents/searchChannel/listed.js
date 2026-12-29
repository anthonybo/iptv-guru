/** A candidate as the other-feeds drawer gets it. */
const toListed = (c) => ({
  id: c.id,
  name: c.name,
  logo: c.logo,
  url: c.url,
  sourceId: c.source_id,
  sourceName: c.source_name,
  sourceType: c.source_type,
  sourceUrl: c.source_url,
  sourceUsername: c.source_username,
  sourcePassword: c.source_password,
  sourceMac: c.source_mac,
  category: c.category,
  epgChannelId: c.epg_channel_id || null,
  epgProgram: c._epgProgram || null,
  epgConfirmed: Boolean(c._epgConfirmed || c._matchDetails?.epgConfirmed),
  broadcaster: c._matchDetails?.broadcasterMatched || null,
  relevanceScore: c.relevanceScore ?? null
});

module.exports = { toListed };
