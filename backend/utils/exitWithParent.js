// A program run by scripts/keepAlive.js ends when that one is gone, even if it was killed
// outright. Otherwise it would keep the port, and the next start could not have it.
const CHECK_MS = 2000;
module.exports = function exitWithParent() {
  const parent = Number(process.env.KEEP_ALIVE_PID);
  if (!parent) return;
  setInterval(() => { if (process.ppid !== parent) process.kill(process.pid, 'SIGTERM'); }, CHECK_MS).unref();
};
