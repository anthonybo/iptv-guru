/**
 * The search indexes' pending-list merge must not run under the pool's 30 s
 * statement timeout: on 2026-11-03 the first merge (a backlog of 85k+ rows)
 * was cancelled at 30 s. No database: the client is faked.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
const { test } = require('node:test');
const assert = require('node:assert');
const { _test: { mergeSearchIndexes } } = require('../services/channelSearchSync');

test('the merge sets its own long statement timeout before merging', async () => {
  const sql = [];
  await mergeSearchIndexes({ query: async (text) => { sql.push(text); return { rows: [] }; } });
  const timeout = sql[0].match(/^SET LOCAL statement_timeout = (\d+)$/);
  assert.ok(timeout, `first statement sets the timeout: ${sql[0]}`);
  assert.ok(Number(timeout[1]) >= 10 * 60 * 1000, `at least 10 minutes, got ${timeout[1]} ms`);
  assert.match(sql[1], /gin_clean_pending_list/);
});
