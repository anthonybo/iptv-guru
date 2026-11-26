/**
 * Adding an account must not report success when its channels were not saved.
 * On 2026-10-27 a statement timeout rolled back account 733's channels; the add
 * logged the error, sent 'complete' anyway, and the bulk add showed it Done. It
 * sat with no channels for a week. No database: the save is faked.
 */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert');

// Capture every SSE frame. detailedProgressService takes broadcastSSEUpdate at
// require time, so replace it before requiring the service.
const sse = require('../utils/sseUtils');
const frames = [];
sse.broadcastSSEUpdate = (data) => { frames.push(data); };
const session = require('../utils/session');
session.getSession = () => null;
session.updateSession = () => {};
const db = require('../services/iptvDatabase');
const { _test: { processChannels } } = require('../services/detailedProgressService');

const channels = Array.from({ length: 50 }, (_, i) => ({
  id: `xtream_${i}`, name: `US: Channel ${i}`, url: `http://h.invalid/${i}.ts`, tvgId: `c${i}.us`, groupTitle: 'US',
}));
// An M3U load: no Xtream credentials, so no account-info request goes out.
const options = { m3uUrl: 'http://h.invalid/get.php' };
let marked;

beforeEach(() => {
  frames.length = 0;
  marked = [];
  db.saveSource = async () => ({ id: 4242 });
  db.associateSourceWithSession = async () => {};
  db.createUserIPTVPreference = async () => {};
  db.markSourceSaveFailed = async (id, message) => { marked.push([id, message]); };
});

test('a failed channel save is reported as failed, on the account and to the browser', async () => {
  db.saveChannels = async () => { throw new Error('canceling statement due to statement timeout'); };
  await processChannels('sess-fail', channels, 2, options);

  const types = frames.map((f) => f.type);
  assert.ok(!types.includes('complete'), `no 'complete' after a failed save (sent: ${types.join(', ')})`);
  const error = frames.find((f) => f.type === 'error');
  assert.ok(error, 'an error frame reaches the bulk add row');
  assert.match(error.message, /^Saving channels failed: canceling statement due to statement timeout$/);
  assert.deepStrictEqual(marked, [[4242, error.message]], 'the account records why it has no channels');
});

test('a successful save still completes, without the old fixed waits', async () => {
  db.saveChannels = async () => ({ saved: channels.length });
  const t0 = Date.now();
  await processChannels('sess-ok', channels, 2, options);
  const elapsed = Date.now() - t0;

  assert.strictEqual(frames.at(-1).type, 'complete');
  assert.deepStrictEqual(marked, []);
  // Two fixed 0.5 s waits used to sit in the middle of every load.
  assert.ok(elapsed < 800, `took ${elapsed} ms`);
});
