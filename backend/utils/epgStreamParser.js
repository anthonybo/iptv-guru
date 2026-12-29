/**
 * EPG Stream Parser
 * Utility for parsing large EPG XML files in a streaming manner.
 * The code lives in utils/epgStream/.
 */
const { parseEpgStream } = require('./epgStream/parse');
const { downloadAndParseEpg } = require('./epgStream/download');

module.exports = {
    parseEpgStream,
    downloadAndParseEpg
};
