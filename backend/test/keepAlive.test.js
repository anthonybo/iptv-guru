/** scripts/keepAlive.js: brings a program back, restarts it on request, and leaves nothing behind. */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { until, alive } = require('./helpers/streamHarness');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keepalive-'));
const KEEP = path.join(__dirname, '../scripts/keepAlive.js');
const env = { ...process.env, KEEP_ALIVE_DIR: dir, KEEP_ALIVE_WAIT_MS: '50', STARTS: path.join(dir, 'starts') };
const script = path.join(dir, 'program.js');
fs.writeFileSync(script, `
  require('fs').appendFileSync(process.env.STARTS, process.pid + '\\n');
  require(${JSON.stringify(path.join(__dirname, '../utils/exitWithParent.js'))})();
  setInterval(() => {}, 1000);`);
const starts = () => { try { return fs.readFileSync(env.STARTS, 'utf8').trim().split('\n').map(Number); } catch { return []; } };
const procs = [];
const run = () => { fs.rmSync(env.STARTS, { force: true }); const p = spawn(process.execPath, [KEEP, 'demo', script], { env, stdio: 'ignore' }); procs.push(p); return p; };
after(() => { procs.forEach((p) => p.kill('SIGKILL')); starts().forEach((pid) => { if (alive(pid)) process.kill(pid, 'SIGKILL'); }); fs.rmSync(dir, { recursive: true, force: true }); });

test('a crash, then a restart on request, then a clean stop', async () => {
  const keeper = run();
  assert.ok(await until(() => starts().length === 1));
  process.kill(starts()[0], 'SIGKILL');
  assert.ok(await until(() => starts().length === 2), 'started again after a crash');
  assert.equal(spawnSync(process.execPath, [KEEP, '--restart', 'demo'], { env }).status, 0);
  assert.ok(await until(() => starts().length === 3), 'started again on request');
  const last = starts()[2];
  const ended = new Promise((r) => { keeper.on('exit', r); });
  keeper.kill('SIGTERM');
  assert.equal(await ended, 0);
  assert.equal(alive(last), false);
  assert.equal(starts().length, 3);
  assert.equal(spawnSync(process.execPath, [KEEP, '--restart', 'demo'], { env }).status, 1, 'not running: says so, ends nothing');
});

test('a second copy waits for the first, so --restart still finds the one that runs', async () => {
  const first = run();
  assert.ok(await until(() => starts().length === 1));
  const second = spawn(process.execPath, [KEEP, 'demo', script], { env, stdio: 'ignore' });
  procs.push(second);
  await new Promise((r) => { setTimeout(r, 1500); });
  assert.equal(starts().length, 1);
  assert.equal(spawnSync(process.execPath, [KEEP, '--restart', 'demo'], { env }).status, 0);
  assert.ok(await until(() => starts().length === 2));
  first.kill('SIGTERM');
  assert.ok(await until(() => starts().length === 3, 6000), 'its turn');
  second.kill('SIGTERM');
  assert.ok(await until(() => !alive(starts()[2])));
});

test('killed outright, its program ends by itself and frees the port', async () => {
  const keeper = run();
  assert.ok(await until(() => starts().length === 1));
  keeper.kill('SIGKILL');
  assert.ok(await until(() => !alive(starts()[0]), 6000));
});
