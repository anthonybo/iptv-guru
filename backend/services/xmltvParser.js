/**
 * XMLTV parser for guide sources going into Postgres (used by epgParserService).
 * parseSinglePassStreaming is the normal path; parseSinglePass keeps the whole
 * file in memory and is only used when streaming is switched off.
 */
const { parseSinglePass } = require('./epg/xmltv/singlePass');
const { parseSinglePassStreaming } = require('./epg/xmltv/streaming');
const { parseXMLTVTimestamp } = require('./epg/xmltv/timestamp');

module.exports = {
  parseSinglePass,
  parseSinglePassStreaming,
  parseXMLTVTimestamp
};
