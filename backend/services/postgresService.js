/**
 * PostgreSQL Database Service
 * Replaces iptvDatabaseService.js for production scalability
 */
// The implementation lives in services/postgres/*; this module keeps the one
// import path (and export names) every caller uses.

const core = require('./postgres/core');
const users = require('./postgres/userData');
const sources = require('./postgres/sources');
const channelSave = require('./postgres/channelSave');
const channelGroups = require('./postgres/channelGroups');
const channelQueries = require('./postgres/channelQueries');

// Export all functions
module.exports = {
    // Core
    pool: core.pool,
    query: core.queryWithRetry,
    transaction: core.transaction,
    healthCheck: core.healthCheck,
    close: core.close,
    waitForReady: core.waitForReady,
    prewarmHotTables: core.prewarmHotTables,
    withHeavyWork: core.withHeavyWork,
    SAVE_LOCK: channelSave.SAVE_LOCK,
    SEARCH_ROWS_LOCK: channelGroups.SEARCH_ROWS_LOCK,
    CHANNEL_NAME_MAX_BYTES: channelGroups.CHANNEL_NAME_MAX_BYTES,
    addChannelNames: channelGroups.addChannelNames,
    savesInFlight: channelSave.savesInFlight,
    markSourceSaveFailed: channelGroups.markSourceSaveFailed,
    flagUnloadedSources: channelGroups.flagUnloadedSources,

    // Users
    createUser: users.createUser,
    getUserByEmail: users.getUserByEmail,
    getUserByUsername: users.getUserByUsername,
    getUserById: users.getUserById,
    updateLastLogin: users.updateLastLogin,

    // Sources
    saveSource: sources.saveSource,
    getUserSources: sources.getUserSources,
    deleteSource: sources.deleteSource,
    lookupServerLocation: sources.lookupServerLocation,

    // Channels
    saveChannels: channelSave.saveChannels,
    replaceChannelGroups: channelGroups.replaceChannelGroups,
    getChannelsForSession: channelQueries.getChannelsForSession,
    queryWithTimeout: core.queryWithTimeout,
    recountSourceCategories: channelGroups.recountSourceCategories,
    getChannelById: channelQueries.getChannelById,
    getAlternateFeeds: channelQueries.getAlternateFeeds,
    ensureChannelsPartition: sources.ensureChannelsPartition,
    dropChannelsPartition: sources.dropChannelsPartition,

    // EPG Matches
    saveEpgMatch: users.saveEpgMatch,
    getMatchedChannels: users.getMatchedChannels,
    deleteEpgMatch: users.deleteEpgMatch,

    // Credentials
    saveCredential: users.saveCredential,
    getCredentialByUsername: users.getCredentialByUsername,
    updateCredentialLastUsed: users.updateCredentialLastUsed,

    // User EPG Sources
    saveUserEpgSource: users.saveUserEpgSource,
    getUserEpgSources: users.getUserEpgSources
};
