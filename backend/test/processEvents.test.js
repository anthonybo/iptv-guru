/** What the main server tells the jobs process: a second process hears it, over Postgres. */
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';
process.env.POSTGRES_DB = require('./helpers/testDb');
require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawn } = require('node:child_process');
const H = require('./helpers/streamHarness');
const pg = require('../services/postgresService');
const processEvents = require('../services/processEvents');
const foreground = require('../services/foregroundWork');
const enrichment = require('../services/tmdbEnrichmentService');

// The jobs side: reports what its own copies of the modules say.
const JOBS = `
  const e = require('./services/processEvents'), f = require('./services/foregroundWork'), t = require('./services/tmdbEnrichmentService');
  const { builtAt } = require('./services/vodServiceRows');
  let signal = f.backgroundSignal();
  process.on('message', (m) => {
    if (m === 'rows') return e.emit('service-rows', { userId: 7, kind: 'movie' });
    process.send({ yielding: f.yielding(), aborted: signal.aborted, paused: t.isPaused() });
  });
  e.listen().then(() => process.send('up'));`;
let jobs;
const ask = () => new Promise((r) => { jobs.once('message', r); jobs.send('state'); });
before(async () => {
  jobs = spawn(process.execPath, ['-e', JOBS], { cwd: path.join(__dirname, '..'), stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { ...process.env, LOG_NAME: 'test-jobs' } });
  await Promise.all([new Promise((r) => { jobs.once('message', r); }), processEvents.listen()]);
});
after(async () => { jobs.kill('SIGKILL'); await processEvents.close(); setTimeout(() => process.exit(process.exitCode || 0), 50).unref(); });

test('the user starting something stops the background work of the other process', async () => {
  assert.deepEqual(await ask(), { yielding: false, aborted: false, paused: false });
  foreground.touch();
  assert.equal(foreground.yielding(), true, 'here at once');
  assert.ok(await H.until(async () => { const s = await ask(); return s.yielding && s.aborted; }, 3000));
});

test('title matching waits while an import or delete runs, and goes on after the last one', async () => {
  const a = enrichment.pause(), b = enrichment.pause();
  assert.equal(enrichment.isPaused(), true);
  assert.ok(await H.until(async () => (await ask()).paused, 3000));
  a(); a(); // letting go twice counts once
  await H.sleep(150);
  assert.equal((await ask()).paused, true);
  b();
  assert.equal(enrichment.isPaused(), false);
  assert.ok(await H.until(async () => !(await ask()).paused, 3000));
});

test('rows rebuilt over there are noticed here', async () => {
  const { builtAt } = require('../services/vodServiceRows');
  jobs.send('rows');
  assert.ok(await H.until(() => builtAt.get('7:movie') > 0, 3000));
});

test('only one copy of the jobs runs; the next one starts when it ends', async () => {
  const onlyOne = require('../services/onlyOne');
  const first = await onlyOne('test-only-one', { retryMs: 50 });
  let second = null;
  const waiting = onlyOne('test-only-one', { retryMs: 50 }).then((c) => { second = c; });
  await H.sleep(250);
  assert.equal(second, null);
  await first.end();
  await waiting;
  await second.end();
});

test('it listens again after losing the database connection', async () => {
  const { rows } = await pg.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE datname = current_database() AND query LIKE 'LISTEN iptvguru_process_events%'`);
  assert.equal(rows.length, 2);
  let heard = false;
  processEvents.on('service-rows', () => { heard = true; });
  assert.ok(await H.until(() => { jobs.send('rows'); return heard; }, 12000));
});
