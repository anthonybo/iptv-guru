#!/usr/bin/env node
/**
 * Runs a program and starts it again whenever it ends, until this one is stopped.
 *
 *   node scripts/keepAlive.js <name> [node options] <script.js>
 *   node scripts/keepAlive.js --restart <name>     end the running one, so it starts afresh
 */
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PID_DIR = process.env.KEEP_ALIVE_DIR || path.join(__dirname, '..', 'data', 'running');
const FIRST_WAIT_MS = Number(process.env.KEEP_ALIVE_WAIT_MS) || 1000;
const LONGEST_WAIT_MS = 30000;
const STEADY_MS = 60000; // ran this long: the next failure starts from the short wait again

// Not .json: nodemon watches those and would restart the main server.
const pidFile = (name) => path.join(PID_DIR, `${name}.pid`);

/** The running copy, if any. A number can be reused by another program: only one that still runs this script. */
function running(name) {
  try {
    const info = JSON.parse(fs.readFileSync(pidFile(name), 'utf8'));
    return execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(info.pid)]).toString().includes(info.script) ? info : null;
  } catch (_) { return null; }
}

function restart(name) {
  const info = running(name);
  if (!info) {
    console.error(`${name} is not running`);
    process.exit(1);
  }
  process.kill(info.pid, 'SIGTERM');
  console.log(`${name}: restarting`);
}

function run(name, args) {
  const script = args[args.length - 1];
  let child = null;
  let stopping = false;
  let wait = FIRST_WAIT_MS;
  let timer = null;

  const start = () => {
    const at = Date.now();
    child = spawn(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit'] });
    fs.mkdirSync(PID_DIR, { recursive: true });
    fs.writeFileSync(pidFile(name), JSON.stringify({ pid: child.pid, script }));
    child.on('exit', (code, signal) => {
      if (stopping) process.exit(0);
      if (Date.now() - at > STEADY_MS) wait = FIRST_WAIT_MS;
      console.error(`[keep-alive] ${name} ended (${signal || code}); starting it again in ${wait / 1000} s`);
      timer = setTimeout(start, wait);
      wait = Math.min(wait * 2, LONGEST_WAIT_MS);
    });
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      clearTimeout(timer);
      if (stopping || !child || child.exitCode !== null || child.signalCode) process.exit(0);
      stopping = true;
      child.kill('SIGTERM');
      setTimeout(() => { child.kill('SIGKILL'); process.exit(0); }, 5000).unref();
    });
  }
  // Ended without a chance to clean up its program: that one notices by itself (KEEP_ALIVE_PID).
  process.env.KEEP_ALIVE_PID = String(process.pid);

  // Another copy of the app, or the last one still ending: one at a time, or --restart loses track.
  const startWhenFree = (told) => {
    if (!running(name)) { start(); return; }
    if (!told) console.error(`[keep-alive] ${name} is already running; waiting for it to end`);
    timer = setTimeout(startWhenFree, 1000, true);
  };
  startWhenFree(false);
}

const [first, ...rest] = process.argv.slice(2);
if (first === '--restart') restart(rest[0]);
else if (first && rest.length) run(first, rest);
else { console.error('usage: keepAlive.js <name> [node options] <script.js> | --restart <name>'); process.exit(2); }
