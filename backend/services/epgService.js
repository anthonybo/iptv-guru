/**
 * EPG Service: Xtream provider calls and the older in-memory guide helpers.
 * The code lives in services/epg/. The guide itself is in Postgres, loaded by
 * epgParserService and workers/epgSync.js.
 */
const { loadXtreamEPG, fetchXtreamAccountInfo } = require('./epg/xtream');
const { loadAllExternalEPGs, loadSingleEpgSource, parseEPG } = require('./epg/loadSource');
const { createTestEpgSource } = require('./epg/testSource');
const { generateEpgSummary } = require('./epg/summary');
const { searchEpg } = require('./epg/search');

module.exports = {
    parseEPG,
    loadAllExternalEPGs,
    loadXtreamEPG,
    fetchXtreamAccountInfo,
    loadSingleEpgSource,
    getEpgSummary: generateEpgSummary,
    createTestEpgSource,
    searchEpg
};
