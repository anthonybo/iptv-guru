/**
 * Live chatter (2026-11-28): X refused the saved session, its search came back empty with
 * no error, and the panel just looked empty for days. getFeed now says authExpired.
 * services/socialFeedService.js. The scraper is faked; posts live in iptvguru_test.
 */
process.env.POSTGRES_DB = require('./helpers/testDb');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
require('dotenv').config({ quiet: true });
process.env.POSTGRES_DB = require('./helpers/testDb');

const { test, after } = require('node:test');
const assert = require('node:assert');
const pg = require('../services/postgresService');

let profile = async () => { throw new Error('Response status: 401 | headers: ...'); };
const fake = { searchTweets: async function* () { /* nothing, and no error: what X's refusal looks like */ }, getProfile: (...a) => profile(...a) };
require.cache[require.resolve('../services/xScraper')] = {
    id: 'xScraper', filename: require.resolve('../services/xScraper'), loaded: true,
    exports: { getScraper: async () => fake, isConfigured: () => true, SearchMode: { Latest: 1 } },
};
const { getFeed } = require('../services/socialFeedService');

after(async () => { await pg.pool.end(); });

test('an empty search on a session X refuses (401) reports authExpired', async (t) => {
    try { await pg.query('SELECT 1 FROM social_feed_posts LIMIT 1'); } catch (e) { return t.skip(`no test database: ${e.message}`); }
    const a = await getFeed('nosuchtag_expired', { force: true });
    assert.strictEqual(a.authExpired, true);
    assert.deepStrictEqual(a.posts, []);
    // The command that renews it, with this backend's own path (works from any folder).
    assert.strictEqual(a.refreshCommand, `npm run x-login --prefix ${require('path').resolve(__dirname, '..')}`);
});
