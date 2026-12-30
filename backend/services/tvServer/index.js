/**
 * The TV list server (listServer/): which computer it is on, putting it there, turning it on and off,
 * taking it away, and keeping its copy of the lists current (sender.js). Set on the TV Lists page.
 */
const path = require('path');
const fs = require('fs');
const logger = require('../../config/logger');
const pg = require('../postgresService');
const computer = require('./computer');
const { sender, send } = require('./sender');
const { ListError } = require('../tvLists/logins');

const BACKEND = path.join(__dirname, '../..');
const SCRIPT = path.join(BACKEND, 'listServer/deploy/list-server.sh');
const ESBUILD = path.join(BACKEND, '../frontend/node_modules/esbuild');
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

let settings = null; // the tv_server row
let sending = null;
let job = null; // what is being done to it now, or how the last thing failed

const script = (host, args, opts) => computer.run(host, `sh ~/list-server/list-server.sh ${args}`, opts);

/** Reads the settings, and sends the lists there from now on if it is on. */
async function start() {
  try {
    settings = (await pg.query('SELECT * FROM tv_server')).rows[0] || null;
  } catch (err) { logger.warn(`[tv-server] settings: ${err.message}`); return; }
  sending?.stop();
  sending = null;
  if (!settings?.enabled) return;
  const { host, user_id: userId } = settings;
  sending = sender({ copy: () => require('../tvLists/listCopy').copyFor(userId), deliver: (copy, arrived) => send(copy, host, arrived) });
  sending.start(5000);
}

const isOwner = (userId) => settings?.user_id === userId;
function mustOwn(userId) {
  if (settings && !isOwner(userId)) throw new ListError('Another user set up the TV server, so only they can change it', 403);
  if (job && !job.error) throw new ListError(`Wait until this is done: ${job.step}`, 409);
}

async function save(changes) {
  const s = { ...settings, ...changes };
  await pg.query(`
    INSERT INTO tv_server (id, user_id, host, port, enabled, addresses) VALUES (1, $1, $2, $3, $4, $5)
    ON CONFLICT (id) DO UPDATE SET user_id = $1, host = $2, port = $3, enabled = $4, addresses = $5, updated_at = now()`,
  [s.user_id, s.host, s.port, s.enabled, s.addresses]);
  await start();
}

/** The list server as one file, so the other computer needs Node and nothing else. */
async function program() {
  if (!fs.existsSync(ESBUILD)) throw new Error('The app is missing a part it needs for this. Run npm install in the frontend folder');
  const { outputFiles } = await require(ESBUILD).build({
    entryPoints: [path.join(BACKEND, 'listServer/index.js')], bundle: true, platform: 'node', target: 'node20', write: false, logLevel: 'silent'
  });
  return outputFiles[0].text;
}

const put = (host, name, content) => computer.run(host,
  `umask 077; mkdir -p ~/list-server/data && cat > ~/list-server/${name}.new && mv ~/list-server/${name}.new ~/list-server/${name}`, { input: content, timeout: 120e3 });

/** Puts it on a computer and starts it; one it was on before is cleaned up after the new one works. */
async function install(userId, host, port) {
  const before = settings;
  const step = (text, done) => { job = { ...job, step: text, done }; };
  step('Connecting', 1);
  await computer.run(host, 'uname -s');
  step('Copying the program', 2);
  await put(host, 'list-server.js', await program());
  await put(host, 'list-server.sh', fs.readFileSync(SCRIPT, 'utf8'));
  step('Starting it', 3);
  await script(host, `install ${port}`);
  const found = (await script(host, 'addresses')).split('\n').map((s) => s.trim()).filter(Boolean);
  step('Sending your lists', 4);
  await save({ user_id: userId, host, port, enabled: true, addresses: found.map((a) => `http://${a}:${port}`) });
  sending.changed();
  for (let i = 0; i < 90 && sending.status.state !== 'sent'; i++) {
    if (sending.status.state === 'failed') throw new Error('It runs, but your lists could not be sent yet. That is tried again every minute');
    await pause(1000);
  }
  if (before && before.host !== host) {
    step('Removing it from the old computer', 5);
    await script(before.host, 'uninstall').catch((err) => {
      throw new Error(`It works in its new place, but could not be removed from ${before.host || 'this computer'}: ${err.message}`);
    });
  }
}

/** Starts work that takes a while; the page asks how it goes. */
function begin(what, steps, work) {
  job = { what, steps, step: 'Starting', done: 0, error: null };
  work().then(() => { job = null; }).catch((err) => {
    logger.warn(`[tv-server] ${what}: ${err.message}`);
    job = { ...job, error: err.message };
  });
  return job;
}

const actions = {
  install(userId, { host, port = 8090 } = {}) {
    const to = host ? String(host).trim() : null;
    const at = Number(port);
    if (to && !computer.HOST.test(to)) throw new ListError('Write it as user@address, such as pi@raspberrypi');
    if (!Number.isInteger(at) || at < 1024 || at > 65535) throw new ListError('The port is a number from 1024 to 65535');
    return begin('install', settings && settings.host !== to ? 5 : 4, () => install(userId, to, at));
  },
  on: () => begin('on', 1, async () => { job.step = 'Turning it on'; await script(settings.host, 'start'); await save({ enabled: true }); }),
  // Off here first: whatever the other computer answers, nothing is sent there any more.
  off: () => begin('off', 1, async () => { job.step = 'Turning it off'; await save({ enabled: false }); await script(settings.host, 'stop'); }),
  restart: () => begin('restart', 1, async () => { job.step = 'Restarting it'; await script(settings.host, 'restart'); }),
  uninstall: () => begin('uninstall', 1, async () => {
    job.step = 'Removing it';
    await script(settings.host, 'uninstall');
    await pg.query('DELETE FROM tv_server');
    await start();
  }),
  /** For a computer that is gone: only this app forgets it. */
  forget: () => begin('forget', 1, async () => { await pg.query('DELETE FROM tv_server'); await start(); })
};

/** What the page shows: the settings, what is being done, and what the computer itself says. */
async function view(userId, { ask = true } = {}) {
  const own = isOwner(userId);
  const out = { setUp: Boolean(settings), own: !settings || own, job: own || !settings ? job : null };
  if (!own) return out;
  const { host, port, enabled, addresses } = settings;
  Object.assign(out, { host, port, enabled, addresses, sent: statusFor(userId) });
  if (!ask || (job && !job.error)) return out;
  try {
    const said = Object.fromEntries((await script(host, 'status', { timeout: 15e3 })).split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    out.computer = { running: said.running === 'yes', installed: said.installed === 'yes', name: said.name, temperature: Number(said.temperature) || null, server: said.server ? JSON.parse(said.server) : null };
  } catch (err) { out.unreachable = err.message; }
  return out;
}

/** How much room it has, and what the lists take there; null when there is none. */
async function space(userId) {
  if (!settings || !isOwner(userId)) return null;
  const { host } = settings;
  try {
    const [disk, lists] = (await computer.run(host, 'df -Pk ~ | tail -1; du -sk ~/list-server', { timeout: 15e3 })).trim().split('\n').map((l) => l.trim().split(/\s+/));
    return { host, bytes: disk[1] * 1024, free: disk[3] * 1024, lists: lists[0] * 1024 };
  } catch (err) { return { host, unreachable: err.message }; }
}

const statusFor = (userId) => (sending && isOwner(userId) ? { ...sending.status } : null);

module.exports = {
  start,
  view,
  space,
  /** install, on, off, restart, uninstall or forget. */
  act(userId, what, options) {
    if (!Object.hasOwn(actions, what)) throw new ListError('No such action', 404);
    mustOwn(userId);
    if (what !== 'install' && !settings) throw new ListError('There is no TV server yet');
    return actions[what](userId, options);
  },
  log: async (userId) => { if (!isOwner(userId)) throw new ListError('There is no TV server yet', 404); return script(settings.host, 'log 40', { timeout: 15e3 }); },
  changed: (userId) => { if (isOwner(userId)) sending?.changed(); },
  /** How far the user's latest change is, or null when no list server is on. */
  statusFor,
  /** What a TV types in to reach it; empty = it uses this computer. */
  addressesFor: (userId) => (sending && isOwner(userId) ? settings.addresses : [])
};
